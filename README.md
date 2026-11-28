# Grouped Spaces

A [Herdr Desktop](https://github.com/herdrdev/herdr-app) mod that groups the spaces sidebar into
one foldable group per project, using a groups file on each machine.

Status: early development. The mod, the layout and the config file format are not released yet;
this README describes the intended behaviour.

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

Spaces not listed in the file, and machines without a file, look exactly as in the shipped
sidebar and come after the groups.

Behaviour:

- Groups come only from the groups file on the machine that owns the spaces. The mod reads it
  through the mod API (`readTextFile` with `on: <machine>`), also for remote machines.
  The mod never writes the file.
- Groups appear in file order. Inside a group: the main checkout, then nested repos, then
  worktrees.
- The file is re-read when the space list changes, rate-limited.
- Other shipped behaviour is kept: rename, close, agent status, worktree nesting.
- Fold state is kept per client and is not synced between clients.
- Least privilege: the mod reads one file per machine. It does not use the network and does
  not run programs.

Out of scope: mobile clients, syncing fold state between clients, and creating or editing
groups by hand in the UI.

## Requirements

- Herdr Desktop at the version pinned in [`.herdr-version`](.herdr-version). Other versions may
  work but are not tested.
- Desktop only.

## Install and update

The repository follows Herdr's convention for shared layouts and mods: a `mods/grouped-spaces/`
folder and a layout file in `layouts/`. The layout is a clone of the shipped `main` layout whose
sidebar block uses `grouped-spaces` instead of `spaces`. The mod needs this layout; installing the
mod alone does not change the shipped `main` layout, because shipped layouts are read-only.

The layout name `grouped-spaces` below is provisional until the layout file is added.

### With the Herdr agent

In a terminal inside Herdr, ask your coding agent:

```
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/subyard/herdr-grouped-spaces
```

Herdr's guide tells the agent to read every file first, report what the mod accesses, copy the
mod folder and layout without overwriting existing names, run `herdr-app check` and switch to
the layout.

### Manually

From a checkout of this repository, with Herdr's home at `~/.config/herdr-app` (or
`$HERDR_APP_HOME`):

```sh
cp -r mods/grouped-spaces ~/.config/herdr-app/mods/
cp layouts/grouped-spaces.json ~/.config/herdr-app/layouts/
herdr-app check ~/.config/herdr-app/mods/grouped-spaces
herdr-app do layout.switch '{"name":"grouped-spaces"}'
```

You can also switch layouts with `ctrl-shift-l` or from the settings screen.
`ctrl-shift-l` switches back to your previous layout; deleting the two copied items removes the mod.
If Herdr's window breaks, `ctrl-alt-shift-escape` always returns to the shipped `main` layout.

### Updating

Herdr never updates installed copies of shared mods and layouts. To update, replace
`~/.config/herdr-app/mods/grouped-spaces` and the layout file with the new versions, then run
`herdr-app check` again.

Unverified: Herdr's guide tells the agent never to overwrite an existing name, so asking the agent
to "add" the mod again may install a renamed second copy instead of updating. Ask it explicitly to
replace the existing `grouped-spaces` files, or update manually.

## Config file

> **Draft — format under design.** The path, schema and matching rule below are placeholders.
> Do not write tools against them yet; a later change will define format version 1.

The groups file is this mod's public contract. Intended shape:

- **Path:** one fixed path per machine, under the user's home. Exact path: _to be decided_.
- **Format:** a JSON document with a format version field. A file with an unknown version is
  ignored (see [Fallback](#fallback-and-troubleshooting)).
- **Groups:** an ordered list. Each group has a display name and the rules that select its spaces.
- **Matching:** how a space is assigned to a group (by Herdr space id, by folder prefix of the
  space's repo, or both) and how ties are resolved: _to be decided_.

Example: _to be added with format version 1._

## Writing the file from your own tool

Any tool or script may write the groups file: a project manager, a dotfiles script, or a
hand-edited file. The mod only reads it, so the writer owns its content.

Recommendations for writers (final rules come with format version 1):

- Write the file atomically (write a temporary file, then rename) so the mod never reads a
  partial file.
- Write only versions you support; the mod ignores versions it does not know.
- Keep the group order stable; the sidebar uses file order.

Example producer: [Subyard](https://github.com/subyard/subyard), an environment manager for
coding-agent "yards", is planned to write this file automatically for the projects it manages.
Subyard is not required to use the mod.

## Fallback and troubleshooting

If the groups file is missing, invalid, or has an unknown format version, the sidebar for that
machine behaves exactly like the shipped flat `spaces` sidebar. When the file exists but cannot be
used, the mod shows one unobtrusive note in the sidebar.

| Symptom | Check |
|---|---|
| Sidebar is flat, no note | No groups file on that machine, or the layout in use is not `grouped-spaces` (`herdr-app status`). |
| Sidebar is flat, with a note | The file is invalid or has an unknown version; the note gives the reason. |
| A space is outside its group | Its id or folder does not match the group's rules. |
| Groups are stale | The file is re-read on space-list changes, rate-limited; open or close a space, or wait. |
| The mod fails to load | Run `herdr-app check ~/.config/herdr-app/mods/grouped-spaces` and `herdr-app status`. |

## Compatibility and maintenance

The mod follows Herdr releases:

- `.herdr-version` pins the Herdr version the mod is tested against.
- The repository keeps a pristine copy of the shipped `spaces` mod and `main` layout for each
  supported Herdr version. The grouping logic lives in one helper module on top of that base.
- A 3-way merge script moves the mod to a new Herdr version: the old pristine base, the new
  pristine base and this mod's version.
- Weekly CI loads the mod in the latest Herdr release, so upstream changes that make it fail to
  load show up as a failed run. CI does not yet check what the sidebar shows.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache-2.0, the same as Herdr; see [LICENSE](LICENSE). Files derived from Herdr's shipped mods and
layouts keep a header naming their upstream source and Herdr version. Herdr has no NOTICE file, so
there is none to carry over.
