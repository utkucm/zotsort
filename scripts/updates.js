#!/usr/bin/env node
// Write build/updates.json, which tells installed copies of Zotsort about the version just built.
// Run scripts/build.sh first.
const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const { version, applications: { zotero } } = JSON.parse(readFileSync(join(root, "addon/manifest.json")));
const file = `zotsort-${version}.xpi`;
const releases = zotero.update_url.replace(/\/latest\/download\/updates\.json$/, "");

const updates = {
	addons: {
		[zotero.id]: {
			updates: [{
				version,
				update_link: `${releases}/download/v${version}/${file}`,
				update_hash: "sha256:" + createHash("sha256").update(readFileSync(join(root, "build", file))).digest("hex"),
				applications: {
					zotero: {
						strict_min_version: zotero.strict_min_version,
						strict_max_version: zotero.strict_max_version,
					},
				},
			}],
		},
	},
};
writeFileSync(join(root, "build/updates.json"), JSON.stringify(updates, null, 2) + "\n");
console.log("build/updates.json");
