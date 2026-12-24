# Grouped Spaces

Herdr's own window with one change: the spaces list in the sidebar is grouped by project. Each
group has a foldable header with a colored mark and the project's name, and its spaces sit under it
in a steady order: the main checkout with its worktrees, then nested repos, then other worktrees.
Groups come from a small JSON file on each machine (`~/.config/herdr-grouped-spaces/groups.json`)
that any tool can write. Without that file the rows are drawn as in Herdr; when the order is
saved and which drags are allowed differ (below). After Herdr updates itself, a button in the
Spaces heading installs the mod's release for the new Herdr: the mod reaches GitHub (with `curl`)
only while the running app differs from the release it is built for, and installs only on a click.

![Grouped Spaces](preview.png)

## What you see

- The whole window is Herdr's shipped `main` layout (since Herdr 0.1.19: the `sheet-side` sidebar,
  268px on the left, with the search row, the spaces list, the agents list and the footer; tabs,
  the terminal sheet and the Files and Changes panels on the right). Only the spaces list differs.
- **Spaces heading**: Herdr's "Spaces" in 11.5px medium `dim` text, its `+` button on the right.
  When the file keeps groups from showing, a 14px circle with a bold `i` (`dim` border and text)
  sits just left of the `+`; its tooltip says why: no file anywhere, or for each machine the
  problems found in its file (skipped groups, a file not used, Herdr's read error). It also shows,
  first in the tooltip, when `updates().app.version` is known and differs from the release the mod
  is built for (`BUILT_FOR` in `grouping.js`, the app pin in `.herdr-version`): "Grouped Spaces is
  built for Herdr X, but this is Herdr Y." and then "Looking for an update.", "No Grouped Spaces
  release for Herdr Y yet; grouping keeps working meanwhile." or "Could not look for an update:"
  with curl's error. Grouping keeps working. Not on the narrow rail.
- **Update button**: when the release for the running app is found, the note becomes a button
  in its place, "Update for Herdr Y" in `accent` text (short enough for the 268px sidebar; 6px
  side padding, rounded 6px, `hover` background, truncated to the space left), with the note's
  text as its tooltip, ending "Click to update Grouped Spaces for Herdr Y.". While it works it
  reads "Updating…" in `dim`; a failed update keeps the button and its tooltip ends "The update
  failed:" with the error.
- **Group header**, shaped like a space row (28px tall, 8px side padding, 9px gaps, rounded 7px,
  `hover` background on hover; 12px medium text): a 9px square mark with 3px corners in the
  group's color, in the column of the rows' marks (15px wide, 18px with letter marks), the title in
  `foreground`, truncated, and an 11px `dim` chevron on the right (down when open, right when
  folded), as on Herdr's machine headers. A folded header adds before the chevron a `●` in the
  status color when a hidden space is blocked or done, and the number of hidden spaces in 11px
  `dim` text.
- **Mark colors** follow Settings › Look › Space marks, like the rows' own marks: `ansi1`…`ansi6`
  from the theme with color marks, and Herdr's strong colors with letter marks (`#c24f84`,
  `#2f8f55`, `#c8653a`, `#3f74d9`, `#7461e0`, `#1b8a7e`); Herdr's other theme color names from the
  theme; `#rrggbb` as given; `dim` without a color or for anything else. (Up to Herdr 0.1.18 the
  rows' avatars used fixed colors, and so did the headers.)
- **Rows**: Herdr's own space rows (color dot or letter mark, name, repo and branch only where
  unusual, ahead/behind, worktrees under their checkout with a branch icon). Rows inside a group
  are indented 12px; spaces in no group follow the groups unindented.
- **Names in a group**: a row's name goes without a leading `<group title>/` or `<main row's name>/`
  (any case, the longest): `acme/private` reads `private`. It stays in full when nothing would be
  left, when it is the branch's name, or when two rows of the group would read the same. The main
  checkout's row keeps its name and shows no repo name while its terminal is in that checkout's
  repo; branch and ahead/behind stay. Only the drawing changes: letter marks follow the shown name,
  and the rail's tooltip, the space's menu and the agents list keep the full one.
- **Narrow rail** (sidebar under 160px): a group header is a 12px-high cell holding a 3px bar in
  the group's color, 12px wide when open and 20px when folded; its tooltip is the title (and the
  number folded).
- With remote machines, each machine keeps Herdr's machine header; its own groups come under it.

## How it behaves

- Click a group header to fold or unfold it. Folds are remembered per screen (`localStorage`
  `groups.folded`), not shared with other screens.
- Agent status, as in Herdr 0.1.20: the open sidebar's space rows do not show it; the Agents list
  does, and on the narrow rail each space cell has a `●` when blocked or done (working and idle
  stay quiet). A folded group header in the open sidebar shows a `●` when any hidden space is
  blocked or done.
- Click a row to show the space, right-click for its menu, drag to reorder: as in Herdr, except a
  drag only drops within the same group and kind (main checkout, other repos, other worktrees),
  among rows nested alike (top-level, or worktrees under one checkout) and on the same machine,
  because nesting or grouping would put any other drop back, and none on a machine
  that is away. At release this is checked again against the sidebar as it would be drawn then.
- The group order is saved with `space.move`, as Herdr saves worktree nesting, so the numbered
  space shortcuts, next/previous space and other screens follow the sidebar.
- The file is read when the sidebar starts, when a machine's spaces or their folders change (at
  most every 5s), when a machine becomes ready, and every 60s while the window is in front. A
  failed read keeps the last good groups, and the `i` note gives Herdr's error.
- With a missing or unusable file the rows are drawn and look as in Herdr; only the `i` note,
  when the order is saved (the ready and 6-a-minute rules below also hold the shipped worktree
  nesting) and drags differ: the sibling and ready checks above apply without a groups file too.
  A bad group is skipped and noted.
- The whole drawn order is saved in one batch, and only while every machine with a space is
  ready and git has finished checking (also with a failure) every space's folder on machines with
  a usable file; until then nothing is saved and the groups are drawn from the last answers. At
  most 6 batches a minute per screen, so two screens that disagree or writes that fail cost
  little. With a usable file, the `i` note says when the order has not been saved for a minute, or
  the budget holds it.

## Built from

- `layouts/main-grouped.json`: Herdr's `main` layout, unchanged except node `spaces` (shipped:
  `{"mod": "sheet-side", "props": {"part": "spaces"}}`), which becomes `{"mod": "grouped-spaces"}`
  without `props` (the copied `main.js` draws the spaces part when no part is given), plus
  `cloned_from: {name: "main", version}`. Built by
  `scripts/make-layout.mjs` from the pristine copy in `base/<version>/layouts/main.json`.
- `mods/grouped-spaces/`: a copy of every `.js` file of Herdr's shipped `sheet-side` mod
  (`base/<version>/sheet-side/`), so `main.js` draws the `spaces` part exactly as Herdr does.
  `agents.js`, `menus.js` and `sidebar.js` stay byte-identical; the hooks, marked
  `grouped-spaces:`, are in two files:
  - `spaces.js` (class `SpaceList`): the second import line, `initGroups` in the constructor
    (state always; the first read unless Herdr is only checking the mod), `checkGroups` in the
    250ms `checkNew` timer, `rowsFor()` with Herdr's worktree nesting from `ordered()`, `gitFor()`
    for each row's git there, `arranged()` after it (the order drawn and saved by Herdr's own
    `space.move` batch, and checked again at a drop), `hold()` in front of that batch (not now: a
    machine away, git pending, or 6 batches in the last minute), `rewind()` first in `checkNew`,
    `ordered()` and `check()` (one clock reading for each stored time, shifted when the clock is
    set back), `withHeads()` at both places `grouped()` draws rows (with the names from
    `labelsOf()`, on copies of the rows), the full name in `compact()`'s tooltip, `groupHead()` and
    `groupsNote()`, and the sibling, same-group and ready checks (`canDrop()`) in the row's drag
    and again at its release. Folds are saved with the list's own `save()`.
  - `main.js` (class `SheetSide`): the note from `groupsNote()` (given `updates().app.version`) in
    the Spaces heading, before the `+`.
  The space menu and other overlays still open the shipped `sheet-side` mod (`mod: "sheet-side"`
  in the copy), as in Herdr.
- `mods/grouped-spaces/update.js` (`Updater`, made in `initGroups`, checked in `checkGroups`, drawn
  by `groupsNote()`): never while Herdr is only checking the mod, and only while
  `updates().app.version` differs from `BUILT_FOR`, one `curl -fsSL` of
  `https://raw.githubusercontent.com/Dmitry-Borodin/herdr-grouped-spaces/refs/tags/herdr-<running>/mods/grouped-spaces/files.json`
  per running version (curl's 22, no such tag or GitHub's rate limit: no release yet, looked up
  again hourly; another failure is retried after 10 minutes). The click: one `curl --create-dirs` downloads the listed files and
  `layouts/main-grouped.json` into `<appHome()>/.grouped-spaces-update/herdr-<running>/`,
  `herdr-app check` checks the staged mod, and one more `curl` copies them with `file://` URLs over
  the installed copy: the layout first, then the mod's folder with `main.js` last. Both runs pass
  `--fail-early`: with several transfers curl otherwise reports only the last one's status. One process
  for the copy, because each saved file hot-reloads the mod and a reload strands the old build's
  pending calls, while an `exec` already started keeps running; `main.js` last, so the final
  reload sees every new file. The mod's folder comes from the module's path in
  `new Error().stack` (Herdr has no call for it; on Windows a verbatim `\\?\C:\…` or
  `\\?\UNC\…` path, turned back into the plain form), so a copy installed under another name updates
  itself; such a copy has a renamed layout, which is left alone. Any failure before the copy
  leaves the installed files as they were. localStorage `update.releases`, when set, replaces
  the release URL (test-only: the upgrade smoke serves a local release).
- `mods/grouped-spaces/files.json`: the mod's files, sorted (the lint keeps it equal to the
  folder), so a release can add or drop files.
- Releases: a push to master that changes the app pin tags the commit `herdr-<app version>`
  (`.github/workflows/release-tag.yml`, also by hand for the current pin); a tag is never moved.
- `mods/grouped-spaces/grouping.js`: no imports; `BUILT_FOR`, `parseGroups`, `arrange`, `labels`,
  `matchGroup` and `signature`. The file format is [docs/groups-file.md](docs/groups-file.md).
- `mod.json`: `{"place": "none", "title": "Grouped Spaces", "palette": [{"title": "Update Grouped
  Spaces", "command": "grouped-spaces.update"}]}`, like the shipped `sheet-side` plus a title and
  the palette entry for the mod's command `update` (also `herdr-app do grouped-spaces.update`),
  which `update.js` receives with `nextCommand()` and handles as a click on the button (nothing
  until a release is found).
- The mod also works in any other layout whose block that shows `sheet-side` with
  `"part": "spaces"` has `content.mod` set to `grouped-spaces`.
- `herdr` functions: everything the shipped `sheet-side` uses, plus `readTextFile` (local path
  `${home()}/.config/herdr-grouped-spaces/groups.json`; remote, the home-relative path with
  `{on: machine}`) and `home`. The copied files add no `exec`, `hc`, `fetch` or `writeTextFile`:
  the shipped code still runs `git` for branch info and `hc machine ls`, exactly as Herdr's own
  sidebar does. `update.js` adds `exec` (`curl` and `herdr-app` only), `appHome`, `updates`,
  `checking` and `nextCommand`.
- Art: the shipped `mods/workspace-chrome/` icons (chevrons, plus, branch, monitor, server) and
  `frame/welcome/herdr.png` in the search row, all through the shipped code; the group header
  uses the chevrons.

## Watch out

- Shipped layouts and mods are read-only and replaced on start, and `sheet-side` is
  `place: none`: you must ship a layout clone that points the `spaces` block at the new mod.
- Herdr keys a mod's local store by its name and props (`data/<mod>/store.json` without props).
  `main-grouped`'s block had no props before Herdr 0.1.19, so it still has none: with
  `{"part": "spaces"}` an upgrade would open a new, empty store and lose saved folds and
  reconnects.
- Since Herdr 0.1.19 the `main` layout no longer uses the old `spaces` mod (still shipped); the
  list lives in `sheet-side/spaces.js`, and `main.js` imports every other `sheet-side` file, so
  the mod carries them all.
- A remote `readTextFile` runs in that machine's home and does not expand `~`: pass the
  home-relative path.
- Remote space ids carry a `<machine>/` prefix; files on that machine may list either form.
- Keep worktree units whole: a worktree nested under its open checkout moves with it.
- Never persist an order from "not known yet": a worktree joins its group through git. The shipped
  check stores a place's key in `git` only when it finishes, also with a failure (`null`), so a
  key present (`known()`, `Object.hasOwn`) is an answer and one failing space cannot block its
  machine; a first check in flight leaves it absent. Gate writes on that. A grace period does not
  help: after it, two screens fight.
- Theme lookups by a name from the file must use only Herdr's color names: `constructor` and
  friends would return prototype functions.
- `ml_auto()` collapsed the header row in Herdr 0.1.18 (the `+` vanished); the note fills the gap
  with `flex_1()` and right-aligns its mark instead. `ⓘ` is missing from some fonts, so the mark is
  drawn.
- `herdr-app check` writes editor helpers (`jsconfig.json`, `*.d.ts`) into the mod folder; Git
  and the lint ignore them.
- Herdr's sidebar changes in most releases. Rebuild on a new release with
  `scripts/rebase-herdr.sh <version>` (3-way merge against the pristine bases), never by editing
  the old copy by hand.
- Paths (POSIX and Windows), skipped groups and hidden empty groups follow
  [docs/groups-file.md](docs/groups-file.md).

## Done when

- `herdr-app check mods/grouped-spaces` passes, and `node --test` and `node scripts/lint.mjs` pass.
- With no groups file, `main-grouped` draws its rows and looks like `main` (the render tests compare
  the two element by element), apart from the `i` note; the order is saved by the rules above, and
  drags keep the sibling and ready checks.
- With a groups file naming a main checkout folder, opening spaces on that checkout, a nested repo
  in it, a linked worktree of it, another project and a plain folder puts them in the order
  checkout, worktree, nested repo, other project, plain folder (`herdr-app ls`), and the sidebar
  shows one header per group (`scripts/herdr-smoke.sh` does this on a real window).
- Clicking a header folds it (count and attention mark on the header), and a new copy of the
  sidebar starts with the same folds (`localStorage` `groups.folded`).
- `herdr-app status` reports no errors and the log has no mod errors.
- With the mod marked as built for another release and a release for the running app, clicking
  the button installs it and Herdr reloads it with the groups and folds intact
  (`scripts/herdr-upgrade-smoke.sh`, step 4); with matching versions the mod makes no request.
