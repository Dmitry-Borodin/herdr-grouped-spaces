# Grouped Spaces

A [Herdr Desktop](https://github.com/herdrdev/herdr-app) mod that groups the spaces sidebar into
one foldable group per project, using a groups file on each machine.

![Grouped Spaces: the sidebar grouped into Acme and Website, with notes outside any group](preview.png)

Status: first version (schema 1 of the groups file), tested against the Herdr release in
[`.herdr-version`](.herdr-version).

## What it does

`grouped-spaces` replaces Herdr's shipped `spaces` sidebar. On a machine that has a groups file,
the sidebar shows one foldable group per project. A group holds the project's main checkout, its
nested repos (for example a space named `Subyard/private`) and its worktrees. Worktrees stay nested
under their repo, as in the shipped sidebar.

```
Shipped spaces sidebar            Grouped Spaces

this-machine                      this-machine
  Subyard                           v Subyard
    feature-x       (worktree)          Subyard
  Subyard/private                         feature-x   (worktree)
  website                               Subyard/private
  notes                             > website           (folded)
                                      notes             (not in any group)
```

Spaces in no group look exactly as in the shipped sidebar and come after the groups; a machine
without a file looks exactly like the shipped sidebar.

Behaviour:

- Groups come only from the groups file on the machine that owns the spaces. The mod reads it
  through the mod API (`readTextFile` with `on: <machine>`), also for remote machines.
  The mod never writes the file.
- Groups appear in file order. Inside a group: the main checkout with its worktrees, then nested
  repos, then worktrees whose checkout is not open. Groups without spaces are hidden.
- The file is re-read when the space list changes (at most every 5 seconds), when a machine
  reconnects, and every minute while the window is in front.
- The order is saved with Herdr's own `space.move`, so the numbered space shortcuts and other
  screens follow the sidebar.
- Other shipped behaviour is kept: rename, close, agent status, worktree nesting.
- Fold state is kept per client and is not synced between clients.
- Least privilege: the mod adds one read of one file per machine. It adds no network access and
  runs no programs of its own; the shipped sidebar's own `git` and `hc machine ls` calls stay as
  they are. CI checks that the mod calls `exec`, `hc`, `fetch` and `writeTextFile` exactly as
  often as Herdr's shipped sidebar.

Out of scope: mobile clients, syncing fold state between clients, and creating or editing
groups by hand in the UI.

## Requirements

- Herdr Desktop at the version pinned in [`.herdr-version`](.herdr-version). Other versions may
  work but are not tested.
- Desktop only.

## Install and update

The repository is a Herdr layout share: `layouts/main-grouped.json` (Herdr's `main` layout whose
spaces block shows `grouped-spaces`) and `mods/grouped-spaces/`. The mod needs this layout:
shipped layouts are read-only, so installing the mod alone changes nothing.

### With the Herdr agent

In a terminal inside Herdr, ask your coding agent:

```
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/subyard/herdr-grouped-spaces
```

(`herdr.dev/layouts/subyard/herdr-grouped-spaces` once the gallery lists it.) Herdr's guide tells
the agent to read every file first, report what the mod accesses, copy the mod folder and layout
without overwriting existing names, run `herdr-app check` and switch to the layout.

### With the script, or by hand

From a checkout of this repository:

```sh
./install.sh
```

It copies `mods/grouped-spaces` and `layouts/main-grouped.json` into Herdr's home
(`$HERDR_APP_HOME`, else `${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app`), refuses to replace a
`grouped-spaces` mod or `main-grouped` layout that did not come from this repository, runs
`herdr-app check` and switches the open window to `main-grouped`. By hand, the same:

```sh
h="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}"
cp -R mods/grouped-spaces "$h/mods/"
cp layouts/main-grouped.json "$h/layouts/"
herdr-app check "$h/mods/grouped-spaces"
herdr-app do layout.switch '{"name":"main-grouped"}'
```

You can also switch layouts with `ctrl-shift-l` or from the settings screen. To go back:
`herdr-app do layout.switch '{"name":"main"}'`. Deleting the two copied items removes the mod.
If Herdr's window breaks, `ctrl-alt-shift-escape` always returns to the shipped `main` layout.

### Updating

Herdr never updates installed copies of shared layouts and mods. `git pull`, then run
`./install.sh` again: it replaces its own earlier copy (copies, never symlinks).

Unverified: Herdr's guide tells the agent never to overwrite an existing name, so asking the agent
to "add" the layout again may install a renamed second copy instead of updating. Use `install.sh`,
or ask the agent explicitly to replace the existing `grouped-spaces` and `main-grouped` files.

## The groups file

Each machine has its own file at `$HOME/.config/herdr-grouped-spaces/groups.json`, read by the mod
on that machine (also for remote machines). The full contract, with every field, limit and rule,
is [docs/groups-file.md](docs/groups-file.md); a [JSON Schema](docs/groups.schema.json) is next to
it.

```json
{
  "schema": 1,
  "generator": "any-tool",
  "groups": [
    { "id": "acme", "title": "Acme", "color": "ansi4",
      "main": "/srv/work/acme/src",
      "folders": ["/srv/work/acme"], "spaces": ["3f9c2a"] },
    { "id": "tools", "folders": ["/home/dev/tools"] }
  ]
}
```

A space joins the first group that lists its id; else the group with the longest folder that holds
the space's folder (by whole path segments); else, for a linked worktree, the group whose folder
holds its repository. Worktrees nested under an open checkout stay with it.

## Writing the file from your own tool

Any tool or script may write the groups file: a project manager, a dotfiles script, or a
hand-edited file. The mod only reads it, so the writer owns its content.

- Write the file atomically (write a temporary file in the same directory, then rename) so the mod
  never reads a partial file.
- Write `"schema": 1`. A later schema that old readers can still read sets `"compatible": 1`;
  without it, a mod that knows only schema 1 shows no groups for that file
  ([versioning](docs/groups-file.md#versioning)). Only installs from this version on read
  `compatible` and treat an unknown color name as the default; older installs treat a new color
  as invalid and a newer schema as unsupported.
- Keep group ids and order stable: ids remember which groups are folded, and the sidebar uses file
  order.
- With several writers on one machine, each marks its own groups with an `x-<tool>` field and
  keeps everyone else's ([several writers](docs/groups-file.md#several-writers)).

### Ask your agent

In a terminal on the machine that owns the spaces (this computer, a server or a container), ask
your coding agent, saying how to group:

```
Read https://github.com/subyard/herdr-grouped-spaces/blob/master/docs/groups-file.md, then update
the groups file on this machine: one group per project folder under /srv/work.
```

The mod itself is installed only on the desktop; the machine with the spaces needs just the file.

Example producer: [Subyard](https://github.com/subyard/subyard), an environment manager for
coding-agent "yards", writes this file automatically for the projects it manages. Subyard is not
required to use the mod.

## Fallback and troubleshooting

If the groups file is missing, invalid, or has an unsupported schema, the sidebar for that machine
behaves exactly like the shipped flat `spaces` sidebar. A dim `i` beside the header's `+` says why:
its tooltip lists the problems per machine. A missing file is noted only when no machine has a
usable one.

| Symptom | Check |
|---|---|
| Sidebar is flat, no note | The layout in use is not `main-grouped` (`herdr-app status`), or another machine has a usable file. |
| Sidebar is flat, with a note | No file, an invalid file or an unsupported schema; hover the note for the reason. |
| Grouped, with a note | The file is written for a newer schema with `"compatible": 1`; only what schema 1 understands is shown. |
| A space is outside its group | Its id or folder does not match the group's rules ([matching](docs/groups-file.md#which-group-a-space-joins)). |
| Groups are stale | The file is re-read within a minute while the window is in front; switching layouts reads it at once. |
| The mod fails to load | Run `herdr-app check ~/.config/herdr-app/mods/grouped-spaces` and `herdr-app status`. |

## Compatibility and maintenance

The mod follows Herdr releases:

- `.herdr-version` pins the Herdr version the mod is tested against.
- `base/<version>/` keeps pristine copies of the shipped `spaces` mod and `main` layout, with
  their tag, commit and checksums in `SOURCE.json`. `mods/grouped-spaces/main.js` is that `spaces`
  mod with hooks marked `grouped-spaces:`; the grouping logic lives in `grouping.js`.
- `scripts/rebase-herdr.sh <version>` fetches a new release's files into `base/<version>/`, 3-way
  merges the shipped changes into the mod, regenerates the layout and bumps the pins.
  [RECIPE.md](RECIPE.md) describes the result for a rebuild from scratch.
- CI loads the mod in the pinned Herdr release on every pull request, and weekly in the latest
  release: `herdr-app check`, then a real window that must group throwaway checkouts as expected,
  on this computer and on a remote machine (a container reached over ssh with its own groups
  file), so upstream changes show up as a failed run rather than a broken sidebar.
- A weekly run (not part of pull requests) repeats the tests and `herdr-app check` with the pinned
  release on macOS (Apple silicon) and Windows, and opens the window where the runner allows it.

### Provenance

| File | Source | Changes |
|---|---|---|
| `base/0.1.18/spaces/main.js`, `spaces/mod.json`, `layouts/main.json` | Herdr 0.1.18 `defaults/mods/spaces/`, `defaults/layouts/main.json` ([herdrdev/herdr-app@9a9ae13d](https://github.com/herdrdev/herdr-app/tree/9a9ae13d998e6ed74c76e8eb13bdeb2e1420f50c)) | None (byte-identical, checked by `scripts/lint.mjs`). |
| `mods/grouped-spaces/main.js` | Herdr 0.1.18 `defaults/mods/spaces/main.js` | Hooks marked `grouped-spaces:`; header names the source. |
| `layouts/main-grouped.json` | Herdr 0.1.18 `defaults/layouts/main.json` | The `spaces` block shows `grouped-spaces`; `cloned_from` records the source. Generated by `scripts/make-layout.mjs`. |
| Everything else | This repository | |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0, the same as Herdr; see [LICENSE](LICENSE). Files derived from Herdr's shipped mods keep
a header naming their upstream source and Herdr version; the layout, which cannot hold comments,
records it in `cloned_from` and in the provenance table above. Herdr has no NOTICE file, so there
is none to carry over.
