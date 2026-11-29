# Grouped Spaces

Herdr's own window with one change: the spaces list in the sidebar is grouped by project. Each
group has a foldable header with a colored dot and the project's name, and its spaces sit under it
in a steady order: the main checkout with its worktrees, then nested repos, then other worktrees.
Groups come from a small JSON file on each machine (`~/.config/herdr-grouped-spaces/groups.json`)
that any tool can write. Without that file the sidebar looks and works exactly like Herdr's.

![Grouped Spaces](preview.png)

## What you see

- The whole window is Herdr's shipped `main` layout (sidebar 268px on the left with the brand row,
  the spaces list, the agents list and the footer; tab pills, cards and the status bar on the
  right). Only the spaces list differs.
- **Spaces header**: "Spaces" in 11.5px `dim` text, a `+` on the right. When the file keeps
  groups from showing, a 14px circle with a bold `i` (`dim` border and text) sits just left of the
  `+`; its tooltip says why: no file anywhere, or for each machine the problems found in its file
  (skipped groups, a file not used, Herdr's read error).
- **Group header** (26px tall, 8px side padding, 7px gaps, 12px text, rounded 6px, `hover`
  background on hover): an 11px chevron (down when open, right when folded), an 8px dot in the
  group's color (`ansi1`…`ansi6` drawn with the avatar colors `#d9649a`, `#3fae6a`, `#e3814f`,
  `#5b8def`, `#8b7cf6`, `#22a99a`; Herdr's other theme color names from the theme; `#rrggbb` as
  given; `dim` without a color or for anything else) and the title in `foreground`, truncated. A folded header adds, on the right, a
  `●` in the status color when a hidden space is blocked or done, and the number of hidden spaces
  in 11px `dim` text.
- **Rows**: Herdr's own space rows (avatar, name, repo and branch only where unusual,
  ahead/behind, worktrees under their checkout with a branch icon). Rows inside a group are
  indented 12px; spaces in no group follow the groups unindented.
- **Narrow rail** (sidebar under 160px): a group header is a 12px-high cell holding a 3px bar in
  the group's color, 12px wide when open and 20px when folded; its tooltip is the title (and the
  number folded).
- With remote machines, each machine keeps Herdr's machine header; its own groups come under it.

## How it behaves

- Click a group header to fold or unfold it. Folds are remembered per screen (`localStorage`
  `groups.folded`), not shared with other screens.
- Agent status: rows show it as in Herdr (blocked and done speak up, working and idle stay quiet).
  A folded group shows a `●` when any hidden space is blocked or done.
- Click a row to show the space, right-click for its menu, drag to reorder: as in Herdr, except a
  drag only drops within the same group and kind (main checkout, other repos, other worktrees)
  and the same machine, because grouping would put any other drop back. No drag at all on a machine
  waiting for git (its drawn order is not the saved one).
- The group order is saved with `space.move`, as Herdr saves worktree nesting, so the numbered
  space shortcuts, next/previous space and other screens follow the sidebar.
- The file is read when the sidebar starts, when a machine's spaces or their folders change (at
  most every 5s), when a machine becomes ready, and every 60s while the window is in front. A
  failed read keeps the last good groups, and the `i` note gives Herdr's error.
- A missing or unusable file changes nothing but the `i` note; a bad group is skipped and noted.
- The order is saved (`space.move`) only for a machine that is ready, whose file is usable and
  whose git checks for its spaces' current folders have finished, also with a failure (a space
  at its machine's home needs none); until then the groups are drawn from the last answers and
  nothing is saved. While a machine is away the mod does not save order on any machine; it
  catches up when the machine is back. A check that never finishes is reported by the `i` note.
- Sends are bounded so two disagreeing screens stop fighting and an outage heals: per machine at
  most three order batches plus five retries of one that did not land (counted only while
  connected), then one a minute for five minutes, then none until its file, spaces, folders or
  repo answers change (not branch or ahead/behind), it reconnects or the order holds for a minute.
  From the first held send until the order lands, the `i` note says "order not saved".

## Built from

- `layouts/main-grouped.json`: Herdr's `main` layout, unchanged except node `spaces`, whose
  `content.mod` is `grouped-spaces`, plus `cloned_from: {name: "main", version}`. Built by
  `scripts/make-layout.mjs` from the pristine copy in `base/<version>/layouts/main.json`.
- `mods/grouped-spaces/main.js`: a copy of Herdr's shipped `spaces` mod (`base/<version>/spaces/`)
  with hooks marked `grouped-spaces:`. They are the second import line, `initGroups` in `init`,
  `checkGroups` in the 250ms `checkNew` timer, `gitFor()` for each row's git in `ordered()`,
  `arranged()` before Herdr's own `space.move` batch (it returns the order to persist and keeps
  the drawn one in `groupDrawn`, which `ordered()` returns), the `gitKnown` marks where `check()`
  finishes, `withHeads()` at both places `grouped()` draws rows, the same-group check
  in the row's drag, and the note in `render()`.
- `mods/grouped-spaces/grouping.js`: no imports; `parseGroups`, `arrange`, `matchGroup` and
  `signature`. The file format is [docs/groups-file.md](docs/groups-file.md).
- `mod.json`: `{"place": "none", "title": "Grouped Spaces"}`, like the shipped `spaces`.
- The mod also works in any other layout whose block that shows `spaces` has `content.mod` set to
  `grouped-spaces`.
- `herdr` functions: everything the shipped `spaces` uses, plus `readTextFile` (local path
  `${home()}/.config/herdr-grouped-spaces/groups.json`; remote, the home-relative path with
  `{on: machine}`) and `home`. No new `exec`, `hc`, `fetch` or `writeTextFile`: the shipped code
  still runs `git` for branch info and `hc machine ls`, exactly as Herdr's own sidebar does.
- Art: the shipped `mods/workspace-chrome/` icons (chevrons, plus, branch, monitor, server).

## Watch out

- Shipped layouts and mods are read-only and replaced on start, and `spaces` is `place: none`:
  you must ship a layout clone that points the `spaces` block at the new mod.
- A remote `readTextFile` runs in that machine's home and does not expand `~`: pass the
  home-relative path.
- Remote space ids carry a `<machine>/` prefix; files on that machine may list either form.
- Keep worktree units whole: a worktree nested under its open checkout moves with it.
- Never persist an order from "not known yet": a worktree joins its group through git, and the
  shipped check stores `null` both for "not a repo" and for a pending check. Keep a set of places
  whose check finished (`gitKnown`), also with a failure, so one failing space cannot block its
  machine, and gate writes on it, not on `key in git`. A grace period does not help: after it,
  two screens fight.
- Theme lookups by a name from the file must use only Herdr's color names: `constructor` and
  friends would return prototype functions.
- `ml_auto()` collapsed the header row in Herdr 0.1.18 (the `+` vanished); the note fills the gap
  with `flex_1()` and right-aligns its mark instead. `ⓘ` is missing from some fonts, so the mark is
  drawn.
- Herdr's `spaces` changes in most releases. Rebuild on a new release with
  `scripts/rebase-herdr.sh <version>` (3-way merge against the pristine bases), never by editing
  the old copy by hand.
- Paths (POSIX and Windows), skipped groups and hidden empty groups follow
  [docs/groups-file.md](docs/groups-file.md).

## Done when

- `herdr-app check mods/grouped-spaces` passes, and `node --test` and `node scripts/lint.mjs` pass.
- With no groups file, `main-grouped` looks and behaves like `main` (the render tests compare the
  two element by element), apart from the `i` note.
- With a groups file naming a main checkout folder, opening spaces on that checkout, a nested repo
  in it, a linked worktree of it, another project and a plain folder puts them in the order
  checkout, worktree, nested repo, other project, plain folder (`herdr-app ls`), and the sidebar
  shows one header per group (`scripts/herdr-smoke.sh` does this on a real window).
- Clicking a header folds it (count and attention mark on the header), and a new copy of the
  sidebar starts with the same folds (`localStorage` `groups.folded`).
- `herdr-app status` reports no errors and the log has no mod errors.
