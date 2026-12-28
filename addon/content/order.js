/* exported ZotsortOrder */
// The ordering rules, without any Zotero code. Collections are identified by their keys.

var ZotsortOrder = {
	/**
	 * Put items in the saved order. Items that aren't in it keep their relative order, at the end.
	 * @param {{ key: String }[]} items - In Zotero's order
	 * @param {String[]} [keys] - The saved order
	 */
	sort(items, keys) {
		if (!keys?.length) return items;
		let ranks = new Map(keys.map((key, rank) => [key, rank]));
		let rank = item => ranks.get(item.key) ?? keys.length;
		return [...items].sort((a, b) => rank(a) - rank(b));
	},

	/**
	 * @param {String[]} keys - The current order
	 * @param {String[]} moved - Keys to insert, in this order. They can already be in `keys`.
	 * @param {String} anchor - The key to insert them next to
	 * @param {Boolean} after - Insert after the anchor instead of before it
	 */
	place(keys, moved, anchor, after) {
		let rest = keys.filter(key => !moved.includes(key));
		let index = rest.indexOf(anchor);
		if (index === -1) throw new Error(`${anchor} is not among the collections to order`);
		rest.splice(index + (after ? 1 : 0), 0, ...moved);
		return rest;
	},

	/**
	 * Which part of a row the pointer is on
	 * @param {Number} ratio - 0 at the top of the row, 1 at the bottom
	 * @return {"before"|"on"|"after"}
	 */
	zone(ratio) {
		return ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "on";
	},
};

if (typeof module !== "undefined") module.exports = ZotsortOrder;
