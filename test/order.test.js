const test = require("node:test");
const assert = require("node:assert/strict");
const { sort, place, zone } = require("../addon/content/order.js");

const items = keys => [...keys].map(key => ({ key }));
const keys = list => list.map(item => item.key).join("");

test("without a saved order, Zotero's order stays", () => {
	assert.equal(keys(sort(items("ABC"))), "ABC");
	assert.equal(keys(sort(items("ABC"), [])), "ABC");
});

test("saved order, with new collections at the end and unknown keys ignored", () => {
	assert.equal(keys(sort(items("ABCDE"), ["D", "X", "B"])), "DBACE");
});

test("sorting doesn't change the original list", () => {
	let list = items("AB");
	sort(list, ["B", "A"]);
	assert.equal(keys(list), "AB");
});

test("place before and after, in both directions", () => {
	let abcd = [..."ABCD"];
	assert.equal(place(abcd, ["D"], "B", false).join(""), "ADBC");
	assert.equal(place(abcd, ["A"], "C", true).join(""), "BCAD");
	assert.equal(place(abcd, ["D", "A"], "B", true).join(""), "BDAC");
	assert.equal(place(abcd, ["X"], "D", true).join(""), "ABCDX");
	assert.equal(abcd.join(""), "ABCD");
});

test("place next to something that isn't there fails instead of guessing", () => {
	assert.throws(() => place(["A", "B"], ["A"], "X", true));
});

test("the edges of a row mean between, the middle half means on", () => {
	assert.deepEqual([0, 0.2, 0.3, 0.5, 0.7, 0.8, 1].map(zone),
		["before", "before", "on", "on", "on", "after", "after"]);
});
