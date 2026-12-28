#!/bin/bash
# Run the plugin in a real Zotero (Linux), with a throwaway profile and library.
# Needs Xvfb, openbox, xdotool and ImageMagick.
# Usage: test/integration/run.sh /path/to/Zotero_linux-x86_64 [empty output dir]
set -e
zotero=$(realpath "$1")
root=$(realpath "$(dirname "$0")/../..")
work=$(realpath -m "${2:-$(mktemp -d)}")
mkdir -p "$work/profile/extensions" "$work/data" "$work/xdg"

(cd "$root/addon" && zip -qrX "$work/profile/extensions/zotsort@utkucm.github.io.xpi" .)
(cd "$root/test/integration/driver" && zip -qrX "$work/profile/extensions/zotsort-test@utkucm.github.io.xpi" .)
cat > "$work/profile/user.js" <<EOF
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.dataDir", "$work/data");
user_pref("extensions.zotero.firstRun2", false);
user_pref("extensions.zotero.firstRunGuidance", false);
user_pref("extensions.zotero.sync.autoSync", false);
user_pref("extensions.zotero.httpServer.enabled", false);
user_pref("app.update.enabled", false);
EOF

export ZOTSORT_TEST_DIR="$work"
export XDG_DATA_HOME="$work/xdg"
export WORK="$work" ZOTERO="$zotero"
timeout 200 xvfb-run -a -s "-screen 0 1400x1000x24" bash -c '
	openbox > /dev/null 2>&1 & wm=$!
	# The driver asks for real mouse drags and screenshots by writing files
	(while sleep 0.1; do
		if [ -e "$WORK/drag" ]; then
			read -r x1 y1 x2 y2 < "$WORK/drag"
			xdotool mousemove "$x1" "$y1" sleep 0.2 mousedown 1 sleep 0.2
			for i in 1 2 3 4 5 6 7 8; do
				xdotool mousemove $((x1 + (x2 - x1) * i / 8)) $((y1 + (y2 - y1) * i / 8)) sleep 0.08
			done
			xdotool mousemove $((x2 + 1)) "$y2" sleep 0.5
			import -window root "$WORK/drag.png" || true
			xdotool mouseup 1
			rm "$WORK/drag"
		fi
		if [ -e "$WORK/shoot" ]; then
			import -window root "$WORK/$(cat "$WORK/shoot").png" || true
			rm "$WORK/shoot"
		fi
	done) & helper=$!
	"$ZOTERO/zotero" -profile "$WORK/profile" -no-remote -ZoteroDebugText > "$WORK/debug.log" 2>&1
	kill $helper $wm
' || true

node -e '
	const r = JSON.parse(require("fs").readFileSync(process.argv[1]));
	console.log("Zotero " + r.version);
	for (const t of r.results) console.log((t.ok ? "ok      " : "NOT OK  ") + t.name + (t.ok ? "" : "\n" + t.error));
	process.exit(r.results.every(t => t.ok) ? 0 : 1);
' "$work/results.json"
