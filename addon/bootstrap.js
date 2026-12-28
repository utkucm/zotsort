/* global Zotero, Services */

var Zotsort;

function install() {}

async function startup({ id, rootURI }) {
	let scope = { Zotero };
	for (let file of ["order.js", "zotsort.js"]) {
		Services.scriptloader.loadSubScriptWithOptions(rootURI + "content/" + file, {
			target: scope,
			ignoreCache: true,
			allowUnsafeURL: true,
		});
	}
	Zotsort = Zotero.Zotsort = scope.Zotsort;
	await Zotsort.init({ id });
	for (let window of Zotero.getMainWindows()) {
		Zotsort.addToWindow(window);
	}
}

function onMainWindowLoad({ window }) {
	Zotsort?.addToWindow(window);
}

function onMainWindowUnload({ window }) {
	Zotsort?.removeFromWindow(window);
}

function shutdown(_data, reason) {
	// 2 is APP_SHUTDOWN: everything is going away anyway
	if (reason === 2) return;
	for (let window of Zotero.getMainWindows()) {
		Zotsort?.removeFromWindow(window);
	}
	Zotsort?.destroy();
	Zotsort = undefined;
	delete Zotero.Zotsort;
}

function uninstall() {}
