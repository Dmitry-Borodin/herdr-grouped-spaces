# Grouped Spaces

A [Herdr Desktop](https://github.com/herdrdev/herdr-app) mod that groups the spaces sidebar into
one foldable group per project, using a groups file on each machine.

![Grouped Spaces: the sidebar grouped into Acme and Website, with notes outside any group](preview.png)

Status: first version (schema 1 of the groups file), tested against the Herdr release in
[`.herdr-version`](.herdr-version).

## What it does

`grouped-spaces` replaces the spaces list of Herdr's shipped sidebar (the `sheet-side` mod). On a
machine that has a groups file, the sidebar shows one foldable group per project. A group holds
the project's main checkout, its nested repos (for example a space named `acme/private`) and its
worktrees. Worktrees stay nested under their repo, as in the shipped sidebar. The header already
names the project, so its rows do not repeat it: `acme/private` reads `private`.

```
Shipped spaces sidebar            Grouped Spaces

this-machine                      this-machine
  acme                              v Acme
    feature-x       (worktree)          acme
  acme/private                            feature-x   (worktree)
  website                               private
  notes                             > Website           (folded)
                                      notes             (not in any group)
```

Spaces in no group look as in the shipped sidebar and come after the groups; a machine without a
file looks exactly like the shipped sidebar.

- Groups come only from the groups file on the machine that owns the spaces, in file order.
- The order is saved with Herdr's own `space.move`, so space shortcuts and other screens follow
  the sidebar. Other shipped behaviour (rename, close, agent status) is kept.
- Fold state is kept per client, not synced.
- Least privilege: the mod adds one file read per machine and never writes it. Its sidebar code
  calls `exec`, `hc`, `fetch` and `writeTextFile` exactly as often as the shipped sidebar (CI
  checks it). Its own programs run only for updating: when the running Herdr app is another
  release than the mod is built for, one `curl` request to GitHub looks for the matching release,
  and a click on the update button downloads it with `curl`, checks it with `herdr-app check` and
  copies it over the installed mod and layout.

Out of scope: mobile clients, syncing fold state, and editing groups in the UI.

## Requirements

Herdr Desktop at the version pinned in [`.herdr-version`](.herdr-version); other versions are not
tested.

## Install and update

The repository is a Herdr layout share: `layouts/main-grouped.json` (Herdr's `main` layout whose
spaces block shows `grouped-spaces`) and `mods/grouped-spaces/`. The mod needs this layout:
shipped layouts are read-only, so installing the mod alone changes nothing.

With your own layout instead: copy `mods/grouped-spaces/` into Herdr's `mods/` and, in your
layout, set `content.mod` of the block that shows `sheet-side` with `"part": "spaces"` to
`grouped-spaces` (its `props` may go: the mod shows the spaces part by default).

### With the Herdr agent

In a terminal inside Herdr, ask your coding agent:

```
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/Dmitry-Borodin/herdr-grouped-spaces
```

(The gallery link `herdr.dev/layouts/Dmitry-Borodin/herdr-grouped-spaces` works too.) Herdr's guide has
the agent read the files, report what the mod accesses, copy them without overwriting existing
names, run `herdr-app check` and switch to the layout.

### With the script, or by hand

From a checkout of this repository:

```sh
./install.sh
```

It copies the mod and layout into Herdr's home, refuses to replace a `grouped-spaces` mod or
`main-grouped` layout from elsewhere, runs `herdr-app check` and switches to `main-grouped`. By
hand:

```sh
h="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}"
cp -R mods/grouped-spaces "$h/mods/"
cp layouts/main-grouped.json "$h/layouts/"
herdr-app check "$h/mods/grouped-spaces"
herdr-app do layout.switch '{"name":"main-grouped"}'
```

Layouts also switch with `ctrl-shift-l` or in settings; `ctrl-alt-shift-escape` always returns to
the shipped `main` layout. To go back: `herdr-app do layout.switch '{"name":"main"}'`; deleting
the two copied items removes the mod.

### Updating

Update herdr-core at any time. Update the Herdr app, then the mod: the mod is a copy of the app's
sidebar, built for the app release in [`.herdr-version`](.herdr-version), and Herdr never updates
installed copies.

After Herdr updates itself, the Spaces header shows **Update for Herdr Y** beside its `+`. Click
it (or run "Update Grouped Spaces" from the command palette): the mod downloads its release for that Herdr (the tag `herdr-<version>` of this
repository, from raw.githubusercontent.com), checks it with `herdr-app check` and replaces the
installed mod and `main-grouped` layout; Herdr reloads them at once, with your groups and folds
kept. It needs `curl` (shipped with macOS, Windows 10 and later, and Linux) and `herdr-app` on
`PATH`. Until a release for that Herdr is out, a dim `i` there says so and grouping keeps working.
The mod asks GitHub only while the running app differs from the release it is built for, and
installs only on a click. With Herdr on Windows running "This computer" in WSL (`wsl` in
`settings.json`), the mod's programs run inside WSL and the button cannot update the Windows copy:
use `./update.sh` from a checkout on Windows (Git Bash) instead.

From a terminal, in the checkout (also for fixes to the same Herdr release):

```sh
./update.sh
```

It runs `git pull --ff-only`, then `./install.sh`, which replaces its own earlier copy.

Asking the agent to "add" the layout again may install a renamed second copy, so ask it to
replace the existing `grouped-spaces` and `main-grouped` files instead.

## The groups file

Each machine that owns spaces has its own `$HOME/.config/herdr-grouped-spaces/groups.json`. Any
tool, script or person may write it; the mod only reads it. The format, matching and writing rules
are in [docs/groups-file.md](docs/groups-file.md), with a [JSON Schema](docs/groups.schema.json).

```json
{
  "schema": 1,
  "groups": [
    { "id": "acme", "title": "Acme", "color": "ansi4",
      "main": "/srv/work/acme/src",
      "folders": ["/srv/work/acme"], "spaces": ["3f9c2a"] },
    { "id": "tools", "folders": ["/home/dev/tools"] }
  ]
}
```

The mod is installed only on the desktop; a remote machine needs just the file. To have a coding
agent write it, ask it in a terminal on the machine that owns the spaces, saying how to group:

```
Read https://raw.githubusercontent.com/Dmitry-Borodin/herdr-grouped-spaces/master/docs/groups-file.md,
then update the groups file on this machine: one group per project folder under /srv/work.
Keep the other groups.
```

A tool or script that updates the file again and again follows the rules for
[several writers](docs/groups-file.md#several-writers).

[Subyard](https://github.com/subyard/subyard) is one tool that
writes the file for the projects it manages; it is not required.

## Fallback and troubleshooting

A machine whose file is missing or unusable gets the shipped flat sidebar, and a dim `i` beside
the header's `+` says why ([errors](docs/groups-file.md#errors)).

| Symptom | Check |
|---|---|
| Sidebar is flat, no note | The layout in use is not `main-grouped` (`herdr-app status`), another machine has a file, or no space matches a group. |
| Sidebar is flat, with a note | No file, a file that is not used, or one Herdr cannot read; hover the note for the reason. |
| Grouped, with a note | Some groups were skipped, or the file could not be read again and the last groups stay; hover the note. |
| A space is outside its group | Its id or folder does not match the group's rules ([matching](docs/groups-file.md#which-group-a-space-joins)). |
| Groups are stale | The file is re-read every minute while the window is in front; switching layouts reads it at once. |
| The mod fails to load | Run `herdr-app check ~/.config/herdr-app/mods/grouped-spaces` and `herdr-app status`. |

## Compatibility and maintenance

- `mods/grouped-spaces/` is a copy of Herdr's shipped `sheet-side` mod (the sidebar) with hooks
  marked `grouped-spaces:` in `spaces.js` (the space list) and `main.js` (the note in the Spaces
  heading); `agents.js`, `menus.js` and `sidebar.js` are byte-identical copies, needed by
  `main.js`. The grouping logic lives in `grouping.js`, the update button in `update.js`, and
  `files.json` lists the mod's files for the button's download. `base/<version>/` keeps the pristine
  shipped files with their source in `SOURCE.json`.
- `scripts/rebase-herdr.sh <version>` merges a new Herdr release into the mod and bumps the pins.
  [RECIPE.md](RECIPE.md) describes the result for a rebuild from scratch.
- CI runs `herdr-app check` and a real window, locally and with a remote machine, in the pinned
  release on every pull request and in the latest release daily. A daily run also checks each new
  release on macOS and Windows, and a pull request that changes the pins or the updater
  checks the update from the old release, mod and layout, and the update button. A push to
  master that changes the app pin tags the release `herdr-<app version>` for the button. See
  [CONTRIBUTING.md](CONTRIBUTING.md).

### Provenance

| File | Source | Changes |
|---|---|---|
| `base/0.1.21/sheet-side/*`, `layouts/main.json` | Herdr 0.1.21 `defaults/mods/sheet-side/`, `defaults/layouts/main.json` ([herdrdev/herdr-app@4e6c8b3b](https://github.com/herdrdev/herdr-app/tree/4e6c8b3b3a146925aeae9069d4c06d328c2c44a1)) | None (byte-identical, checked by `scripts/lint.mjs`). |
| `mods/grouped-spaces/spaces.js`, `main.js` | Herdr 0.1.21 `defaults/mods/sheet-side/` | Hooks marked `grouped-spaces:`; headers name the source. |
| `mods/grouped-spaces/agents.js`, `menus.js`, `sidebar.js` | Herdr 0.1.21 `defaults/mods/sheet-side/` | None (byte-identical to the base; `scripts/lint.mjs` fails on any change without a `grouped-spaces:` marker). |
| `layouts/main-grouped.json` | Herdr 0.1.21 `defaults/layouts/main.json` | The `spaces` block shows `grouped-spaces`; `cloned_from` records the source. Generated by `scripts/make-layout.mjs`. |
| Everything else | This repository | |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0, the same as Herdr; see [LICENSE](LICENSE). Files changed from Herdr's keep a header
naming their source; unchanged copies stay byte-identical, and the layout records its source in
`cloned_from`; the provenance table above lists them all. Herdr has no NOTICE file to carry over.
