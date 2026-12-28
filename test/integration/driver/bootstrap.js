/* global Zotero, Services, IOUtils, PathUtils, Components, ChromeUtils */
// Runs inside a throwaway Zotero profile. See ../run.sh.

function install() {}
function uninstall() {}
function shutdown() {}

function startup() {
	run().catch(e => Zotero.logError(e));
}

async function run() {
	await Zotero.uiReadyPromise;
	let work = Services.env.get("ZOTSORT_TEST_DIR");
	let results = [];
	let sleep = ms => Zotero.Promise.delay(ms);
	let ok = (value, message) => { if (!value) throw new Error("Expected: " + message); };
	let eq = (a, b, message) => ok(a === b, `${message}: ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
	let until = async (check, message, timeout = 8000) => {
		for (let end = Date.now() + timeout; Date.now() < end; await sleep(50)) {
			if (await check()) return;
		}
		throw new Error("Timed out: " + message);
	};
	let test = async (name, body) => {
		try {
			await body();
			results.push({ name, ok: true });
		}
		catch (e) {
			results.push({ name, ok: false, error: `${e.message}\n${e.stack}` });
		}
	};

	try {
		await until(() => Zotero.Zotsort?._menuID, "plugin started");
		let win = Zotero.getMainWindow();
		await until(() => win.ZoteroPane?.itemsView && win.ZoteroPane.collectionsView, "window ready");
		let tree = win.ZoteroPane.collectionsView;
		await tree.waitForLoad();
		win.moveTo(0, 0);
		win.resizeTo(1300, 950);
		await sleep(1500);
		let { userLibraryID } = Zotero.Libraries;

		let all = {};
		let add = async (name, parent, libraryID = userLibraryID) => {
			let c = all[name] = new Zotero.Collection({ name, libraryID });
			if (parent) c.parentKey = all[parent].key;
			await c.saveTx({ skipSelect: true });
			return c;
		};
		// The sidebar as text: one letter per level of nesting, then the name
		let shown = (view = tree) => view._rows.filter(r => r.isCollection())
			.map(r => ">".repeat(r.level - 1) + r.ref.name).join(" ");
		let consistent = () => tree._rows.every((r, i) => tree._rowMap[r.id] === i);
		let indexOf = c => tree._rowMap["C" + c.id];
		let element = index => win.document.getElementById(`${tree.id}-row-${index}`);
		let open = async (c, state = true) => {
			if (tree.isContainerOpen(indexOf(c)) !== state) await tree.toggleOpenState(indexOf(c));
		};

		/** Drag with synthetic events. `dx` is relative to where the content of the row starts. */
		let drag = async (sources, index, ratio, { dx = 40, drop = true } = {}) => {
			tree.ensureRowIsVisible(index);
			await until(() => element(index), "row rendered");
			let row = element(index);
			let rect = row.getBoundingClientRect();
			let dataTransfer = new win.DataTransfer();
			dataTransfer.effectAllowed = "copyMove"; // as in a real drag
			dataTransfer.setData("zotero/collection", sources.map(c => c.id).join(","));
			let left = row.querySelector(".cell").firstElementChild.getBoundingClientRect().left;
			let options = {
				bubbles: true, cancelable: true, dataTransfer,
				clientX: left + dx, clientY: rect.top + rect.height * ratio,
			};
			row.dispatchEvent(new win.DragEvent("dragover", options));
			let line = win.document.getElementById("zotsort-line")?.getBoundingClientRect() ?? null;
			let nests = row.classList.contains("drop");
			if (drop) {
				row.dispatchEvent(new win.DragEvent("drop", options));
				await sleep(400);
			}
			else {
				row.dispatchEvent(new win.DragEvent("dragleave", options));
			}
			return { line, nests, left, rect };
		};

		for (let name of ["Delta", "Alpha", "Charlie", "Bravo"]) await add(name);
		for (let name of ["c1", "c2", "c3"]) await add(name, "Charlie");
		await add("b1", "Bravo");
		let { Alpha, Bravo, Charlie, Delta, c1, c2, c3, b1 } = all;
		let library = () => tree._rowMap["L" + userLibraryID];

		await test("alphabetical until something is dragged", async () => {
			eq(shown(), "Alpha Bravo Charlie Delta", "sidebar");
			eq(Zotero.Prefs.get("extensions.zotsort.order", true), "{}", "nothing saved");
		});

		await test("every part of a row either nests or reorders", async () => {
			for (let ratio = 0.02; ratio < 1; ratio += 0.04) {
				let { line, nests } = await drag([Delta], indexOf(Alpha), ratio, { drop: false });
				ok(!!line !== nests, `one of the two at ${ratio.toFixed(2)}`);
				if (ratio < 0.2 || ratio > 0.8) ok(line, `line at ${ratio.toFixed(2)}`);
				if (ratio > 0.3 && ratio < 0.7) ok(nests, `nesting at ${ratio.toFixed(2)}`);
			}
		});

		await test("drop before and after a row, keeping the selection", async () => {
			await tree.selectByID("C" + Charlie.id);
			await drag([Delta], indexOf(Alpha), 0.1);
			eq(shown(), "Delta Alpha Bravo Charlie", "moved to the top");
			await drag([Alpha], indexOf(Charlie), 0.9);
			eq(shown(), "Delta Bravo Charlie Alpha", "moved to the bottom");
			await drag([Alpha], indexOf(Delta) - 1, 0.9);
			eq(shown(), "Alpha Delta Bravo Charlie", "below the row before the collections");
			await drag([Alpha], indexOf(Charlie) + 1, 0.1);
			eq(shown(), "Delta Bravo Charlie Alpha", "above the row after the collections");
			eq([...tree.selection.selected].join(), String(indexOf(Charlie)), "selected row");
			eq(tree.getRow(tree.selection.focused).ref, Charlie, "selected collection");
			ok(consistent(), "row map matches rows");
			ok(!win.document.getElementById("zotsort-line"), "line removed");
			ok([Alpha, Delta].every(c => !c.parentID), "parents unchanged");
		});

		await test("several collections at once", async () => {
			await drag([Delta, Bravo], indexOf(Alpha), 0.9);
			eq(shown(), "Charlie Alpha Delta Bravo", "sidebar");
		});

		await test("subcollections have their own order", async () => {
			await open(Charlie);
			eq(shown(), "Charlie >c1 >c2 >c3 Alpha Delta Bravo", "before");
			await drag([c3], indexOf(c1), 0.1);
			eq(shown(), "Charlie >c3 >c1 >c2 Alpha Delta Bravo", "after");
			await drag([c2], indexOf(Charlie), 0.9);
			eq(shown(), "Charlie >c2 >c3 >c1 Alpha Delta Bravo", "dropped below its open parent");
		});

		await test("dropping between rows of another parent moves the collection there", async () => {
			await open(Bravo);
			await drag([b1], indexOf(c3), 0.9);
			eq(shown(), "Charlie >c2 >c3 >b1 >c1 Alpha Delta Bravo", "sidebar");
			eq(b1.parentID, Charlie.id, "parent");
		});

		await test("at the end of a group of subcollections, the pointer selects the level", async () => {
			let inner = await drag([Delta], indexOf(c1), 0.9, { drop: false });
			let outer = await drag([Delta], indexOf(c1), 0.9, { dx: -8, drop: false });
			eq(Math.round(inner.line.left - outer.line.left), 16, "indentation of the line");
			await drag([b1], indexOf(c1), 0.9, { dx: -8 });
			eq(shown(), "Charlie >c2 >c3 >c1 b1 Alpha Delta Bravo", "moved out");
			eq(b1.parentID, false, "top level");
			await drag([b1], indexOf(c1), 0.9);
			eq(shown(), "Charlie >c2 >c3 >c1 >b1 Alpha Delta Bravo", "moved in");
		});

		await test("impossible drops are refused", async () => {
			let before = shown();
			for (let [source, target] of [[Charlie, c2], [Charlie, Charlie]]) {
				let { line } = await drag([source], indexOf(target), 0.9);
				ok(!line, "no line");
			}
			eq(shown(), before, "sidebar");
		});

		await test("dropping onto a row still nests", async () => {
			await drag([Delta], indexOf(Alpha), 0.5);
			eq(Delta.parentID, Alpha.id, "parent");
			await drag([Delta], indexOf(Alpha), 0.1);
			eq(shown(), "Charlie >c2 >c3 >c1 >b1 Delta Alpha Bravo", "and back out");
		});

		await test("renamed, new, trashed and restored collections", async () => {
			Bravo.name = "Aaa";
			await Bravo.saveTx();
			eq(shown(), "Charlie >c2 >c3 >c1 >b1 Delta Alpha Aaa", "renaming keeps the place");
			Charlie.name = "Zulu";
			await Charlie.saveTx();
			await sleep(300);
			eq(shown(), "Zulu >c2 >c3 >c1 >b1 Delta Alpha Aaa", "renaming an open one");
			await add("AAnew");
			eq(shown(), "Zulu >c2 >c3 >c1 >b1 Delta Alpha Aaa AAnew", "new one at the end");
			await add("c0", "Charlie");
			eq(shown(), "Zulu >c2 >c3 >c1 >b1 >c0 Delta Alpha Aaa AAnew", "new subcollection at the end");
			Delta.deleted = true;
			await Delta.saveTx();
			eq(shown(), "Zulu >c2 >c3 >c1 >b1 >c0 Alpha Aaa AAnew", "in the trash");
			await drag([all.AAnew], indexOf(Alpha), 0.1);
			Delta.deleted = false;
			await Delta.saveTx();
			await sleep(300);
			eq(shown(), "Zulu >c2 >c3 >c1 >b1 >c0 Delta AAnew Alpha Aaa", "restored to its place");
			ok(consistent(), "row map matches rows");
		});

		await test("closing and opening, filtering, and reloading keep the order", async () => {
			let before = shown();
			await open(Charlie, false);
			await open(Charlie);
			eq(shown(), before, "reopened");
			await tree.setFilter("c");
			eq(shown(), "Zulu >c2 >c3 >c1 >c0", "filtered");
			await drag([c1], indexOf(c2), 0.1);
			await tree.setFilter("");
			eq(shown(), "Zulu >c1 >c2 >c3 >b1 >c0 Delta AAnew Alpha Aaa", "reordered while filtering");
			await tree.reload();
			tree.selection.selectEventsSuppressed = false;
			eq(shown(), "Zulu >c1 >c2 >c3 >b1 >c0 Delta AAnew Alpha Aaa", "reloaded");
		});

		await test("read-only group: reorder, but don't move", async () => {
			let group = new Zotero.Group();
			Object.assign(group, { id: 123, name: "Group", description: "", editable: true, filesEditable: true, version: 1 });
			await group.saveTx();
			await until(() => tree._rowMap["L" + group.libraryID] !== undefined, "group in the sidebar");
			for (let name of ["g1", "g2", "g3"]) await add(name, null, group.libraryID);
			await add("g1a", "g1", group.libraryID);
			let groupShown = () => shown().slice(shown().indexOf("g"));
			group.editable = false;
			await group.saveTx();
			await sleep(500);
			await open(all.g1);
			await drag([all.g3], indexOf(all.g1), 0.1);
			eq(groupShown().replaceAll(">", ""), "g3 g1 g1a g2", "reordered");
			ok(!(await drag([all.g3], indexOf(all.g1a), 0.1)).line, "no move into g1");
			ok(!(await drag([Alpha], indexOf(all.g1), 0.1)).line, "nothing from another library");
		});
		for (let group of Zotero.Groups.getAll()) await group.eraseTx();
		await sleep(500);

		await test("a real mouse drag", async () => {
			await open(Charlie, false);
			await sleep(300);
			let point = (index, ratio) => {
				let rect = element(index).querySelector(".cell-text").getBoundingClientRect();
				let row = element(index).getBoundingClientRect();
				return [win.mozInnerScreenX + rect.left + 15, win.mozInnerScreenY + row.top + row.height * ratio]
					.map(Math.round);
			};
			let request = [...point(indexOf(Bravo), 0.5), ...point(indexOf(Delta), 0.08)].join(" ");
			let lineSeen = false;
			await IOUtils.writeUTF8(PathUtils.join(work, "drag"), request + "\n");
			await until(async () => {
				lineSeen ||= !!win.document.getElementById("zotsort-line");
				return !await IOUtils.exists(PathUtils.join(work, "drag"));
			}, "drag done", 15000);
			await sleep(800);
			ok(lineSeen, "line shown");
			eq(shown(), "Zulu Aaa Delta AAnew Alpha", "sidebar");
			ok(!win.document.getElementById("zotsort-line"), "line removed");
		});

		await test("the menu item appears for custom orders only and restores sorting by name", async () => {
			let popup = win.document.getElementById("zotero-collectionmenu");
			let menu = async (index) => {
				await tree.selectWait(index);
				let shownPromise = new Promise(r => popup.addEventListener("popupshown", r, { once: true }));
				element(index).dispatchEvent(new win.MouseEvent("contextmenu", {
					bubbles: true, cancelable: true, button: 2, screenX: 300, screenY: 300,
				}));
				await Promise.race([shownPromise, sleep(3000).then(() => { throw new Error("menu not shown"); })]);
				await sleep(300);
				return [...popup.querySelectorAll("menuitem")]
					.filter(m => !m.hidden && /by Name/.test(m.getAttribute("label") ?? ""));
			};
			eq((await menu(indexOf(Alpha))).length, 0, "items for a collection without a custom order");
			popup.hidePopup();
			let items = await menu(library());
			eq(items.map(m => m.getAttribute("label")).join(), "Sort Top-Level Collections by Name", "label");
			let answer = (async () => {
				let dialog;
				await until(() => (dialog = [...Services.wm.getEnumerator(null)]
					.find(w => w.location.href.includes("commonDialog"))), "question");
				await sleep(500);
				dialog.document.querySelector("dialog").getButton("accept").click();
			})();
			items[0].doCommand();
			popup.hidePopup();
			await answer;
			await sleep(800);
			eq(shown(), "Aaa AAnew Alpha Delta Zulu", "by name");
			await open(Charlie);
			eq(shown(), "Aaa AAnew Alpha Delta Zulu >c1 >c2 >c3 >b1 >c0", "subcollections keep their order");
		});

		await test("a damaged saved order falls back to sorting by name", async () => {
			let saved = Zotero.Prefs.get("extensions.zotsort.order", true);
			Zotero.Prefs.set("extensions.zotsort.order", "{oops", true);
			await Zotero.Zotsort.refresh();
			eq(shown(), "Aaa AAnew Alpha Delta Zulu >b1 >c0 >c1 >c2 >c3", "sidebar");
			Zotero.Prefs.set("extensions.zotsort.order", saved, true);
			await Zotero.Zotsort.refresh();
		});

		await test("disabling restores Zotero's code and order, enabling brings the order back", async () => {
			let { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
			let addon = await AddonManager.getAddonByID("zotsort@utkucm.github.io");
			await addon.disable();
			await sleep(800);
			eq(shown(), "Aaa AAnew Alpha Delta Zulu >b1 >c0 >c1 >c2 >c3", "by name");
			ok(!(await drag([Delta], indexOf(Alpha), 0.1)).line, "no line");
			await addon.enable();
			await sleep(1200);
			eq(shown(), "Aaa AAnew Alpha Delta Zulu >c1 >c2 >c3 >b1 >c0", "custom order");
			await drag([Delta], indexOf(Alpha), 0.1);
			eq(shown(), "Aaa AAnew Delta Alpha Zulu >c1 >c2 >c3 >b1 >c0", "dragging works again");
		});

		await test("a new window and a new session of the sidebar use the order", async () => {
			let expected = shown();
			let closed = win;
			win = null;
			closed.close();
			await sleep(1000);
			Zotero.openMainWindow();
			await until(() => (win = Zotero.getMainWindow())?.ZoteroPane?.collectionsView, "new window");
			tree = win.ZoteroPane.collectionsView;
			await tree.waitForLoad();
			await sleep(1500);
			eq(shown(), expected, "sidebar");
			await drag([Delta], indexOf(Alpha), 0.9);
			eq(shown(), "Aaa AAnew Alpha Delta Zulu >c1 >c2 >c3 >b1 >c0", "dragging in the new window");
		});
	}
	catch (e) {
		results.push({ name: "setup", ok: false, error: `${e.message}\n${e.stack}` });
	}
	await IOUtils.writeJSON(PathUtils.join(work, "results.json"), { version: Zotero.version, results });
	Services.startup.quit(Components.interfaces.nsIAppStartup.eForceQuit);
}
