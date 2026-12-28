/* global Zotero, ZotsortOrder, Services, Localization */
/* exported Zotsort */

var Zotsort = {
	PREF: "extensions.zotsort.order",
	INDENT: 16, // CHILD_INDENT in Zotero's collectionTree.jsx

	async init({ id }) {
		this.id = id;
		this.l10n = new Localization(["zotsort.ftl"], true);
		this._patches = new Map(); // object that was patched -> function that restores it
		this._lines = new Map(); // window -> the line that shows where a collection will land
		this._patchRows();
		this._registerMenu();
	},

	destroy() {
		Zotero.MenuManager.unregisterMenu(this._menuID);
		for (let restore of this._patches.values()) restore();
		this._patches.clear();
		if (Object.keys(this._getOrders()).length) this.refresh();
	},

	addToWindow(window) {
		window.MozXULElement.insertFTLIfNeeded("zotsort.ftl");
		try {
			this._patchTree(window);
		}
		catch (e) {
			// Zotero's own order and dragging keep working
			Zotero.logError(e);
			return;
		}
		if (Object.keys(this._getOrders()).length) this.refresh([window]);
	},

	removeFromWindow(window) {
		window.document.querySelector('[href="zotsort.ftl"]')?.remove();
		let restore = this._patches.get(window);
		this._patches.delete(window);
		restore?.();
	},

	// ---------------------------------------------------------------- saved order

	/** @return {Object} library ID -> parent collection key, or "" for the top level -> keys in order */
	_getOrders() {
		let json = Zotero.Prefs.get(this.PREF, true) || "{}";
		if (json !== this._json) {
			try {
				this._orders = JSON.parse(json);
			}
			catch (e) {
				Zotero.logError(e);
				this._orders = {};
			}
			this._json = json;
		}
		return this._orders;
	},

	/** @param {Zotero.Collection|null} parent - Null for the top level of the library */
	getOrder(libraryID, parent) {
		return this._getOrders()[libraryID]?.[parent ? parent.key : ""];
	},

	/** @param {String[]|null} keys - Null goes back to sorting by name */
	setOrder(libraryID, parent, keys) {
		let orders = JSON.parse(JSON.stringify(this._getOrders()));
		let library = orders[libraryID] ??= {};
		if (keys) {
			library[parent ? parent.key : ""] = keys;
		}
		else {
			delete library[parent ? parent.key : ""];
			if (!Object.keys(library).length) delete orders[libraryID];
		}
		Zotero.Prefs.set(this.PREF, JSON.stringify(orders), true);
	},

	/** Collections directly under a parent, in the order in which the sidebar shows them */
	getChildren(libraryID, parent, includeTrashed = false) {
		let children = parent
			? Zotero.Collections.getByParent(parent.id, false, includeTrashed)
			: Zotero.Collections.getByLibrary(libraryID, false, includeTrashed);
		return ZotsortOrder.sort(children, this.getOrder(libraryID, parent));
	},

	/**
	 * Move collections to a place in the sidebar, under another parent if necessary
	 * @param {Zotero.Collection[]} collections - All in the target's library
	 * @param {{ parent: Zotero.Collection|null, anchor: Zotero.Collection, after: Boolean }} target
	 */
	async move(collections, { parent, anchor, after }) {
		let { libraryID } = anchor;
		let parentID = parent ? parent.id : false;
		let reparented = collections.filter(c => (c.parentID || false) !== parentID);
		if (reparented.length) {
			await Zotero.DB.executeTransaction(async () => {
				for (let collection of reparented) {
					collection.parentID = parentID;
					await collection.save({ undoAction: "undo-action-move-collection" });
				}
			});
		}
		// Collections in the trash are included, so that they return to their place when restored
		let current = this.getChildren(libraryID, parent, true).map(c => c.key);
		let keys = ZotsortOrder.place(current, collections.map(c => c.key), anchor.key, after);
		if (keys.join() !== current.join()) this.setOrder(libraryID, parent, keys);
		await this.refresh();
	},

	// ---------------------------------------------------------------- sidebar

	/** Collection trees in the main windows. Zotero 11 can have several per window. */
	_getTrees(windows = Zotero.getMainWindows()) {
		return windows.flatMap(({ ZoteroPane }) => (
			ZoteroPane?.libraryViews?.map(view => view.collectionsView) ?? [ZoteroPane?.collectionsView]
		)).filter(Boolean);
	},

	/** Rebuild the sidebar, keeping the selection and scroll position */
	async refresh(windows) {
		for (let tree of this._getTrees(windows)) {
			try {
				await tree.waitForLoad();
				await this._refreshTree(tree);
			}
			catch (e) {
				Zotero.logError(e);
			}
		}
	},

	async _refreshTree(tree) {
		let { selection } = tree;
		let selectedIDs = [...selection.selected].map(index => tree.getRow(index)?.id);
		let focusedID = tree.getRow(selection.focused)?.id;
		let scroller = tree.domEl.querySelector(".virtualized-table");
		let scrollTop = scroller?.scrollTop;
		try {
			await tree.reload(); // also suppresses select events
			let find = id => tree._rows.findIndex(row => row.id === id);
			let indexes = selectedIDs.map(find).filter(index => index !== -1);
			if (indexes.length) {
				selection.select(indexes[0]);
				for (let index of indexes.slice(1)) selection.toggleSelect(index);
				let focused = find(focusedID);
				if (focused !== -1) selection.focused = selection.pivot = focused;
			}
		}
		finally {
			selection.selectEventsSuppressed = false;
		}
		if (scroller) scroller.scrollTop = scrollTop;
	},

	_patchRows() {
		let proto = Zotero.CollectionTreeRow.prototype;
		let original = proto.getChildren;
		if (typeof original !== "function") throw new Error("CollectionTreeRow.getChildren() not found");
		let zotsort = this;
		proto.getChildren = function () {
			let children = original.apply(this, arguments);
			try {
				if (this.isLibrary(true) || this.isCollection()) {
					let parent = this.isCollection() ? this.ref : null;
					return ZotsortOrder.sort(children, zotsort.getOrder(this.ref.libraryID, parent));
				}
			}
			catch (e) {
				Zotero.logError(e);
			}
			return children;
		};
		this._patches.set(proto, () => proto.getChildren = original);
	},

	_patchTree(window) {
		if (this._patches.has(window)) return;
		let proto = window.require("zotero/collectionTree").prototype;
		let { onDragOver, onDrop, _addSortedRow } = proto;
		for (let method of [onDragOver, onDrop, _addSortedRow, proto.reload, proto.setDropEffect]) {
			if (typeof method !== "function") throw new Error("Zotero's collection tree has changed");
		}
		let zotsort = this;

		proto.onDragOver = function (event, index) {
			let drop = zotsort._getDrop(this, event, index);
			if (!drop) {
				zotsort._hideLine(window);
				return onDragOver.apply(this, arguments);
			}
			event.preventDefault();
			// Leave the row that Zotero was highlighting or about to expand
			this._dragoverRow = null;
			this._dropRow = null;
			for (let row of this.domEl.querySelectorAll(".row.drop")) row.classList.remove("drop");
			if (this._collapseExpandedRowsTimer) {
				window.clearTimeout(this._collapseExpandedRowsTimer);
				this._collapseExpandedRowsTimer = null;
			}
			this.setDropEffect(event, "move");
			zotsort._showLine(window, drop);
			return false;
		};

		proto.onDrop = async function (event, index) {
			zotsort._hideLine(window);
			let drop = zotsort._getDrop(this, event, index);
			if (!drop) return onDrop.apply(this, arguments);
			try {
				await zotsort.move(drop.collections, drop);
				// Collapse what was opened during the drag, except where the collections landed
				for (let c = drop.parent; c; c = Zotero.Collections.get(c.parentID)) {
					this._expandedRowsOnDrag?.delete("C" + c.id);
				}
				await this.closeContainersExpandedOnDrag?.();
			}
			catch (e) {
				Zotero.logError(e);
				Services.prompt.alert(window, "Zotsort", zotsort.l10n.formatValueSync("zotsort-move-failed"));
			}
			return undefined;
		};

		// Zotero uses this for new, renamed, moved and restored collections. It goes by name.
		proto._addSortedRow = async function (type, id) {
			let index = await _addSortedRow.apply(this, arguments);
			if (type !== "collection" || index === false) return index;
			try {
				return zotsort._repositionRow(this, id) ?? index;
			}
			catch (e) {
				Zotero.logError(e);
				return index;
			}
		};

		let hide = () => this._hideLine(window);
		let onLeave = (event) => {
			if (!event.relatedTarget?.closest?.(".row")) hide();
		};
		window.addEventListener("dragend", hide, true);
		window.addEventListener("dragleave", onLeave, true);
		// A drag that ends outside the window doesn't always send the events above
		window.addEventListener("mousemove", hide, true);

		this._patches.set(window, () => {
			Object.assign(proto, { onDragOver, onDrop, _addSortedRow });
			window.removeEventListener("dragend", hide, true);
			window.removeEventListener("dragleave", onLeave, true);
			window.removeEventListener("mousemove", hide, true);
			hide();
			this._lines.delete(window);
		});
	},

	/**
	 * Move the row of a collection that was just added, and is still closed, to its place
	 * @return {Number|undefined} The new index, if there's a custom order and the row is in the tree
	 */
	_repositionRow(tree, id) {
		let collection = Zotero.Collections.get(id);
		let { libraryID } = collection;
		let parent = collection.parentID ? Zotero.Collections.get(collection.parentID) : null;
		let from = tree._rowMap["C" + id];
		if (from === undefined || !this.getOrder(libraryID, parent)) return undefined;

		let rows = tree._rows;
		let [row] = rows.splice(from, 1);
		let siblings = this.getChildren(libraryID, parent).map(c => "C" + c.id);
		let position = siblings.indexOf(row.id);
		let following = new Set(siblings.slice(position + 1));
		let to = rows.findIndex(r => following.has(r.id));
		if (to === -1) {
			// Last one: go after the preceding sibling and everything under it
			let preceding = new Set(siblings.slice(0, position));
			to = rows.findLastIndex(r => preceding.has(r.id));
			if (to === -1) {
				to = from;
			}
			else {
				do to++;
				while (to < rows.length && rows[to].level > row.level);
			}
		}
		rows.splice(to, 0, row);
		tree._refreshRowMap();
		return to;
	},

	// ---------------------------------------------------------------- dragging

	/**
	 * What a drop between rows would do. Null for everything that Zotero handles itself, such as
	 * dropping a collection on another one.
	 */
	_getDrop(tree, event, index) {
		try {
			let { dataTransfer } = event;
			if (!dataTransfer.types.includes("zotero/collection")) return null;
			let element = event.currentTarget;
			if (!element?.classList.contains("row")) return null;
			let rect = element.getBoundingClientRect();
			let zone = ZotsortOrder.zone((event.clientY - rect.top) / rect.height);
			if (zone === "on") return null;

			// Where the content of the row starts, and of rows at other levels
			let start = (element.querySelector(".cell")?.firstElementChild ?? element).getBoundingClientRect().left;
			let level = tree.getLevel(index);
			let left = l => start + (l - level) * this.INDENT;
			let target = this._getTarget(tree, index, zone, l => event.clientX < left(l));
			if (!target) return null;

			let ids = dataTransfer.getData("zotero/collection").split(",").map(Number);
			let collections = this._getMovable(ids, target);
			if (!collections) return null;
			return {
				...target,
				collections,
				line: {
					left: left(target.level),
					right: rect.right,
					top: zone === "before" ? rect.top : rect.bottom,
				},
			};
		}
		catch (e) {
			Zotero.logError(e);
			return null;
		}
	},

	/**
	 * @param {Function} isLeftOf - Whether the pointer is to the left of a level's rows
	 * @return {{ parent, anchor, after, level }|null}
	 */
	_getTarget(tree, index, zone, isLeftOf) {
		let row = tree.getRow(index);
		if (zone === "before") {
			if (row.isCollection()) return this._nextTo(row, false);
			// The first row after the collections, such as a saved search or the trash
			index--;
			let previous = tree.getRow(index);
			if (!previous?.isCollection() || previous.ref.libraryID !== row.ref?.libraryID) return null;
			// Its left edge is that of a top-level collection, so that's where the drop goes
			while (previous.level > row.level) previous = tree.getRow(index = tree.getParentIndex(index));
			return this._nextTo(previous, true);
		}

		let next = tree.getRow(index + 1);
		if (!row.isCollection()) {
			// Above the first collection
			let isAbove = row.isLibrary(true) || row.isRecentlyRead?.();
			return isAbove && next?.isCollection() && next.ref.libraryID === row.ref.libraryID
				? this._nextTo(next, false) : null;
		}
		if (next?.isCollection() && next.level > row.level) return this._nextTo(next, false);
		// After the last subcollection, moving the pointer left selects an outer level
		let nextLevel = next?.isCollection() && next.ref.libraryID === row.ref.libraryID ? next.level : 0;
		while (row.ref.parentID && row.level > nextLevel && isLeftOf(row.level)) {
			row = tree.getRow(index = tree.getParentIndex(index));
		}
		return this._nextTo(row, true);
	},

	_nextTo(row, after) {
		let { parentID } = row.ref;
		return {
			parent: parentID ? Zotero.Collections.get(parentID) : null,
			anchor: row.ref,
			after,
			level: row.level,
		};
	},

	/** @return {Zotero.Collection[]|null} Null if they can't be moved to the target */
	_getMovable(ids, { parent, anchor }) {
		let collections = ids.map(id => Zotero.Collections.get(id));
		if (collections.some(c => !c || c.libraryID !== anchor.libraryID)) return null;
		// Subcollections stay in a parent that's dragged along with them
		collections = collections.filter(c => !collections.some(other => other.hasDescendent("collection", c.id)));
		let isInside = c => parent && (c === parent || c.hasDescendent("collection", parent.id));
		if (collections.includes(anchor) || collections.some(isInside)) return null;
		let isMove = collections.some(c => (c.parentID || null) !== (parent?.id ?? null));
		if (isMove && !Zotero.Libraries.get(anchor.libraryID).editable) return null;
		return collections;
	},

	_showLine(window, { line }) {
		let element = this._lines.get(window);
		if (!element) {
			element = window.document.createElementNS("http://www.w3.org/1999/xhtml", "div");
			element.id = "zotsort-line";
			element.style.cssText = "position: fixed; height: 2px; border-radius: 1px; z-index: 1000;"
				+ "pointer-events: none; background: var(--color-accent, SelectedItem);";
			this._lines.set(window, element);
		}
		if (!element.isConnected) window.document.documentElement.append(element);
		element.style.left = line.left + "px";
		element.style.width = Math.max(0, line.right - line.left - 4) + "px";
		element.style.top = line.top - 1 + "px";
	},

	_hideLine(window) {
		this._lines.get(window)?.remove();
	},

	// ---------------------------------------------------------------- menu

	_registerMenu() {
		// Zotero 8 and 9 have collectionTreeRow only. In later versions, reading it throws.
		let getRow = (context) => {
			let rows = context.collectionTreeRows ?? [context.collectionTreeRow];
			return rows.length === 1 ? rows[0] : null;
		};
		let item = (l10nID, matches) => ({
			menuType: "menuitem",
			l10nID,
			onShowing: (_event, context) => {
				let row = getRow(context);
				context.setVisible(!!row && matches(row)
					&& !!this.getOrder(row.ref.libraryID, row.isCollection() ? row.ref : null));
			},
			onCommand: (event, context) => this._reset(event.target.ownerDocument.defaultView, getRow(context)),
		});
		this._menuID = Zotero.MenuManager.registerMenu({
			menuID: "zotsort-collection",
			pluginID: this.id,
			target: "main/library/collection",
			menus: [
				item("zotsort-menu-reset-collection", row => row.isCollection()),
				item("zotsort-menu-reset-library", row => row.isLibrary(true)),
			],
		});
	},

	async _reset(window, row) {
		let { prompt } = Services;
		let choice = prompt.confirmEx(
			window,
			this.l10n.formatValueSync("zotsort-reset-title"),
			this.l10n.formatValueSync("zotsort-reset-text", { name: row.ref.name }),
			prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING + prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_CANCEL,
			this.l10n.formatValueSync("zotsort-reset-button"), null, null, null, {}
		);
		if (choice !== 0) return;
		this.setOrder(row.ref.libraryID, row.isCollection() ? row.ref : null, null);
		await this.refresh();
	},
};
