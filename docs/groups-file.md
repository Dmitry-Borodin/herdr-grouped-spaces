# The groups file (schema 1)

The groups file is Grouped Spaces' public contract: any tool, script or person may write it, and
the mod only reads it. This page is the whole format. A [JSON Schema](groups.schema.json) describes
the same rules for editors and validators.

## Where it lives

```
$HOME/.config/herdr-grouped-spaces/groups.json
```

There is one file **per machine**, on the machine that owns the spaces: this computer's file groups
this computer's spaces, and a remote machine's file (connected with `hc machine add`) groups the
spaces on that machine. The path is always under `$HOME/.config`; `XDG_CONFIG_HOME` is ignored,
because the mod reads remote files without running programs there and so cannot ask for it.

The mod reads the file:

- when the window opens and whenever a layout switch starts the sidebar;
- when that machine's list of spaces or their folders change (at most every 5 seconds);
- when the machine's connection becomes ready again;
- every 60 seconds while the Herdr window is in front.

A file over the mod's 256 KiB limit is invalid (see [Errors](#errors)). A read that fails (the
machine is unreachable, or the file is over Herdr's own 1 MiB read limit) keeps the groups from the
last good read.

## Example

```json
{
  "schema": 1,
  "generator": "my-project-tool 2.3",
  "groups": [
    {
      "id": "acme",
      "title": "Acme",
      "color": "ansi4",
      "main": "/srv/work/acme/src",
      "folders": ["/srv/work/acme"],
      "spaces": ["3f9c2a"]
    },
    { "id": "tools", "folders": ["/home/dev/tools"] }
  ]
}
```

## Fields

Top level:

| Field | Required | Meaning |
|---|---|---|
| `schema` | yes | The integer `1` for this page's format. A newer integer is read as described in [Versioning](#versioning); anything that is not an integer of at least 1 is "invalid". |
| `compatible` | no | The oldest reader schema that still reads this file correctly: an integer from 1 to `schema`. Default: `schema`. See [Versioning](#versioning). |
| `groups` | yes | An array of groups, at most 200. The sidebar shows them in this order. |
| `generator` | no | Free text naming the tool that wrote the file. Not used by the mod. |

A group:

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique within the file, `[A-Za-z0-9._-]{1,64}`. Also the key that remembers whether the group is folded, so keep it stable. |
| `title` | no | What the header shows, up to 80 characters. Default: `id`. |
| `color` | no | The header's dot: `#rrggbb`, or one of Herdr's theme color names: `ansi0` … `ansi15`, `background`, `surface`, `canvas`, `chrome`, `popover`, `raised`, `hover`, `selected`, `border`, `input`, `foreground`, `muted`, `dim`, `accent`, `accent_foreground`, `solid`, `solid_foreground`, `selection`, `working`, `blocked`, `done`, `idle`, `unknown`. Default: a dim dot. Any other lowercase name (`[a-z][a-z0-9_]{0,63}`) is read as no color, the default dot, so later versions may add names; other strings are invalid. |
| `main` | no | The project's main checkout, an absolute path. Its space comes first in the group. Default: the first entry of `folders`. |
| `folders` | one of these two | Absolute POSIX paths (start with `/`, no `~`), at most 64. A space belongs to the group when its folder is one of them or inside one. |
| `spaces` | one of these two | Space ids, at most 500, as that machine knows them (`herdr-app ls` lists them). For a remote machine, the id with or without the `<machine>/` prefix Herdr shows. |

Every group needs at least one entry in `folders` or `spaces`. Trailing slashes in paths are
ignored.

**Windows:** spaces there have folders like `C:\work\acme`, which no POSIX path in `folders` or
`main` can match. A file on a Windows machine lists its spaces by id in `spaces`; without `main`,
a group keeps its spaces' previous order within each kind (repos and folders, then worktrees). Unknown fields are ignored at every level; names starting with `x-` are reserved for
producers' own data.

## Which group a space joins

For each space, the first rule that matches wins:

1. **Space id:** a group lists the space's id in `spaces`.
2. **Folder:** the space's folder (the one Herdr made it in; a later `cd` in its terminals does not
   change it) is one of a group's `folders` or inside one. Paths match by whole segments: `/srv/acme` holds `/srv/acme/src` but not
   `/srv/acme-old`. The longest matching folder wins; on a tie, the earlier group. A space with
   an empty folder (it starts in its machine's home) never matches a folder rule; list its id.
3. **Worktree repo:** for a linked Git worktree that rule 2 did not place, the same folder rule on
   its repository's Git directory (`git rev-parse --git-common-dir`). A worktree checked out under
   `~/.herdr/worktrees/` therefore joins the group of the repository it came from.

Worktree spaces that the shipped sidebar nests under an open checkout always stay with that
checkout, whatever their own folder matches.

## Order in the sidebar

On each machine, groups come first, in file order, each under a foldable header; groups without
spaces are hidden. Inside a group:

1. the main checkout (the space whose folder is `main`), with its worktrees under it;
2. other repositories and folders, such as nested repos (`acme/src/private`);
3. worktrees whose own checkout is not open.

Otherwise the previous order is kept. Spaces in no group follow, in their previous order, without a
header. The mod saves this order with Herdr's own `space.move`, as the shipped sidebar does for
worktrees, so the numbered space shortcuts, next and previous space and other connected screens
follow the sidebar. It saves a machine's order only while it has that machine's file and git has
really answered for every space's current folder there; until then it draws the groups from what
it last knew and saves nothing, and if git never answers for a space, the `i` note says that
machine's groups are shown but not saved. A space at its machine's home needs no answer. If the
order does not stick (two screens disagree because one has an older file, or writes fail), a
screen sends at most three orders plus five retries of one that did not land, then one attempt a
minute for five minutes, then none until a file, space, folder or repository changes, the machine
reconnects or the order holds for a minute; until the order lands, the `i` note says "order not saved: another screen disagrees or
writes fail". Retries are counted only
while the machine is connected, so an outage does not use them up. Fold state is kept per screen and is not shared. A space can be dragged only among the
spaces of its own group and kind (main checkout, other repos, other worktrees), since any other
drop would be put back; while git has not answered for a machine's spaces, they cannot be dragged.

## Errors

The file is checked as a whole. Every problem is collected, in file order; if there is any, the
mod ignores the file and that machine's sidebar looks exactly like Herdr's shipped one.

| Status | When | What the sidebar shows |
|---|---|---|
| missing | No file. | No groups. A dim `i` beside the `+` explains the path, only when no machine has a usable file. |
| invalid | Not JSON, wrong shapes, duplicate ids, over a limit, a `schema` that is not an integer of at least 1, or a `compatible` that is not an integer from 1 to `schema`. | No groups on that machine; the `i` tooltip lists the problems. |
| unsupported | `schema` is above `1` and `compatible` is missing or above `1`. | No groups on that machine; the `i` tooltip names the schema. |

A file with a newer `schema` and `compatible: 1` is not an error: its groups show, and the `i`
tooltip quietly says "written for schema N; showing what schema 1 understands".

Limits: the file is at most 256 KiB, 200 groups, 64 folders and 500 space ids per group.

## Versioning

`schema` names the format a file is written in; `compatible` names the oldest reader schema that
still reads it correctly. This reader is schema 1:

| File | This reader |
|---|---|
| `schema: 1` (with or without `compatible: 1`) | Reads it as described on this page. |
| `schema` N above 1, `compatible: 1` | Reads only the fields on this page and ignores the rest. Its groups show, with the quiet `i` note "written for schema N; showing what schema 1 understands". |
| `schema` N above 1, no `compatible`, or `compatible` above 1 | "unsupported": no groups on that machine; the `i` note names the schema. |
| `schema` not an integer of at least 1, or `compatible` not an integer from 1 to `schema` | "invalid". |

In a compatible read the fields this page defines are checked as strictly as in a schema 1 file:
a wrong `folders` makes the file invalid whatever its schema says. Fields this page does not
define never cause a problem, at any level.

A change keeps an old reader correct, and so needs neither a new `schema` nor a lower
`compatible`, only when it is one of these:

- a new optional field in a group, or a new optional top-level key, whose absence the old reader
  may assume;
- a new value of an existing field whose unknown values this page says are read as absent. So far
  that is `color` only: an unknown name is the default dot.

Anything else (a new required field, a new meaning or shape for an existing field, a new value an
old reader would reject or misread) is a new `schema`.

These rules (reading `compatible`, and an unknown color name as the default dot) apply only to
installs of Grouped Spaces from this version on. Older installs read a new color name as invalid
and any schema other than 1 as unsupported, whatever `compatible` says.

For writers:

- Bump `schema` only for changes an old reader would misread.
- Set `compatible` to the oldest schema that still reads the file correctly: `1` when a schema 1
  reader showing only what it knows is still right, otherwise the new schema (or leave it out).
- A file written for schema 1 readers needs no `compatible`.

## Writing the file

- Write atomically: write a temporary file in the same directory, then rename it over
  `groups.json`. The directory exists for that.
- Write schema 1 until a later version of this page says otherwise; see [Versioning](#versioning)
  for when a version changes.
- Keep group ids and order stable: ids remember folds, and the order is what people see.
- Prefer `folders` for projects and `spaces` for exceptions: ids change when a space is closed and
  opened again.

## Several writers

One file may have several writers on the same machine: for example an environment manager, your
own script and a coding agent. Each writer then keeps the others' groups:

- **Mark your groups.** Put a field named after your tool, `x-<tool>`, in every group you write,
  for example `"x-my-tool": {}`; its value is your own data. A group without any such mark was
  written by hand.
- **Change only your groups.** Update or remove only the groups that carry your mark. Keep every
  other group as it is: its fields, including unknown ones, and its place in the file. Add new
  groups after the existing ones.
- **Never take over a group.** If an id you want is used by a group without your mark, choose
  another id for yours, for example with a suffix; do not adopt a group because its id, title or
  folders match.
- **Keep the rest of the file.** Keep top-level keys you do not use. `generator` names the last
  writer only; a file is never off limits because it names another tool.
- **Stay within the limits by shrinking your own groups.** If the merged file would go over a
  [limit](#errors), leave out your own groups (or their `spaces` lists), never other groups.
- **Read, change, write atomically.** Read the file, apply your change, and just before the rename
  check that the file is still what you read; if it changed, start again from the new file.

A file without marks is all hand-written groups: a writer that finds one keeps every group in it
and adds its own.

## With a coding agent

An agent can write the file directly or write a script that does. Give it this page and say how
to group, for example:

```
Read https://github.com/subyard/herdr-grouped-spaces/blob/master/docs/groups-file.md, then update
the groups file on this machine: one group per project folder under /srv/work.
```

The agent should:

1. list the projects and the folders that belong to each;
2. read the current file, if there is one, and keep the groups it does not own
   ([Several writers](#several-writers));
3. write one group per project with a stable `id`, a `title`, `folders` and, when it knows the
   main checkout, `main`, each marked with its own `x-<tool>` field;
4. check the result against [groups.schema.json](groups.schema.json) and the limits, then write it
   atomically.
