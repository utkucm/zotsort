# Zotsort

A Zotero plugin that lets you put collections in your own order by dragging them in the sidebar. Works with Zotero 8 to 11.

## Install

Download `zotsort-<version>.xpi` from the [latest release](https://github.com/utkucm/zotsort/releases/latest). In Zotero, open Tools → Plugins and drag it onto the window.

Zotero installs new versions by itself, as long as automatic updates are on in the Plugins window.

## Use

- **Reorder**: drag a collection to the edge between two rows. A line shows where it will land.
- **Nest**: drop it on the middle of a row, as in Zotero without the plugin.
- **Move and place in one step**: drop it between the subcollections of another collection. The line's indentation shows the level. After the last subcollection, move the pointer left to pick an outer level.
- **Go back to sorting by name**: right-click a collection → Sort Subcollections by Name, or a library → Sort Top-Level Collections by Name. The items appear only where you've set an order.

You can drag several selected collections at once.

## Good to know

- Each group of sibling collections is sorted by name until you drag something in it. From then on, new collections are added at its end, and renamed ones keep their place.
- The order is saved on this computer, in Zotero's settings. It doesn't sync, and the web and mobile apps keep sorting by name.
- Only the sidebar uses your order. Menus such as Add to Collection still sort by name.
- In group libraries, the order is only yours. You can reorder read-only groups too, but not move collections to another parent there.
- If you disable or remove the plugin, Zotero sorts by name again. Your order is kept in case you come back.
- Zotero has no official way to change the collection order, so the plugin changes internal sidebar code. Each release is limited to the Zotero versions it was tested with.

## Development

```sh
scripts/build.sh                                         # build/zotsort-<version>.xpi
node --test test/*.test.js                               # ordering rules
test/integration/run.sh /path/to/Zotero_linux-x86_64     # whole plugin in a real Zotero (Linux, Xvfb, openbox, xdotool, ImageMagick)
```

`addon/content/order.js` has the ordering rules, `addon/content/zotsort.js` does everything else.

### Releasing a version

1. Change `version` in `addon/manifest.json`. For a new Zotero version, run the integration test on it and then raise `strict_max_version`.
2. Commit, then push a matching tag:

   ```sh
   git tag v0.1.0 && git push origin main v0.1.0
   ```

GitHub Actions tests and builds the plugin and publishes a release with the `.xpi` and `updates.json`. Zotero looks for `updates.json` in the latest release, so the repository must be public and its releases must not be marked as pre-releases.

## License

[MIT](LICENSE)
