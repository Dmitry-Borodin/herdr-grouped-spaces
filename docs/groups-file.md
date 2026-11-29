# The groups file (schema 1)

The groups file is Grouped Spaces' public contract: any tool, script or person may write it, and
the mod only reads it. This page is the whole format; the [JSON Schema](groups.schema.json)
describes the same rules for editors and validators.

## Where it lives

```
$HOME/.config/herdr-grouped-spaces/groups.json
```

There is one file **per machine**, on the machine that owns the spaces: this computer's file groups
this computer's spaces, and a remote machine's file (connected with `hc machine add`) groups the
spaces on that machine. The path is always under `$HOME/.config`; `XDG_CONFIG_HOME` is ignored.

The mod reads the file when the sidebar starts, when that machine's spaces or their folders
change, when the machine reconnects, and every minute while the window is in front. A read that
fails keeps the groups from the last good read ([Errors](#errors)).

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
| `schema` | yes | The integer `1` for this page's format; see [Versioning](#versioning). |
| `compatible` | no | The oldest reader schema that still reads this file correctly: an integer from 1 to `schema`. Default: `schema`. |
| `groups` | yes | An array of groups, shown in this order. |
| `generator` | no | Free text naming the tool that wrote the file. Not used by the mod. |

A group:

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique within the file, `[A-Za-z0-9._-]{1,64}`. It also remembers whether the group is folded. |
| `title` | no | What the header shows, up to 80 characters. Default: `id`. |
| `color` | no | The header's dot: `#rrggbb` or a Herdr theme color name: `ansi0` … `ansi15`, `background`, `surface`, `canvas`, `chrome`, `popover`, `raised`, `hover`, `selected`, `border`, `input`, `foreground`, `muted`, `dim`, `accent`, `accent_foreground`, `solid`, `solid_foreground`, `selection`, `working`, `blocked`, `done`, `idle`, `unknown`. Without it, or with any other name matching `[a-z][a-z0-9_]{0,63}`, the dot is dim; other strings are invalid. |
| `main` | no | The project's main checkout, an absolute path; its space comes first in the group. Default: the first entry of `folders`. |
| `folders` | one of these two | Absolute POSIX paths (start with `/`, no `~`). A space belongs to the group when its folder is one of them or inside one. |
| `spaces` | one of these two | Space ids as that machine knows them (`herdr-app ls` lists them); for a remote machine, with or without the `<machine>/` prefix Herdr shows. |

Every group needs at least one entry in `folders` or `spaces`. Trailing slashes in paths are
ignored. Unknown fields are ignored at every level; names starting with `x-` are reserved for
writers' own data.

**Windows:** folders such as `C:\work\acme` never match `folders` or `main`, so a file on a
Windows machine lists its spaces by id.

## Which group a space joins

For each space, the first rule that matches wins:

1. **Space id:** a group lists the space's id in `spaces`.
2. **Folder:** the space's folder (the one Herdr opened it in, not where its terminals `cd` to) is
   one of a group's `folders` or inside one, by whole path segments: `/srv/acme` holds
   `/srv/acme/src` but not `/srv/acme-old`. The longest matching folder wins; on a tie, the earlier
   group. A space with an empty folder (it starts in its machine's home) matches only by id.
3. **Worktree repo:** for a linked Git worktree that rule 2 did not place, rule 2 on its
   repository's Git directory (`git rev-parse --git-common-dir`), so a worktree under
   `~/.herdr/worktrees/` joins its repository's group.

A worktree nested under an open checkout always stays with that checkout.

## Order in the sidebar

On each machine, groups come first, in file order, each under a foldable header; groups without
spaces are hidden. Inside a group:

1. the main checkout (the space whose folder is `main`), with its worktrees under it;
2. other repositories and folders, such as nested repos (`acme/src/private`);
3. worktrees whose own checkout is not open.

Otherwise the previous order is kept. Spaces in no group follow, in their previous order, without a
header. The mod saves the order with Herdr's `space.move`, so space shortcuts and other screens
follow the sidebar. It saves a machine's order only after git has answered for all its spaces
outside its home; until then they cannot be dragged. The `i` note says when an order is not saved.
A space can be dragged only within its own group and kind (the three steps above). Fold state is
kept per screen.

## Errors

The file is checked as a whole and every problem is listed, in file order. A file with any
problem is ignored, and that machine's sidebar looks exactly like Herdr's shipped one.

| Status | When | What the sidebar shows |
|---|---|---|
| missing | No file. | No groups. A dim `i` beside the `+` names the path, only when no machine has a usable file. |
| invalid | Not JSON, wrong shapes, duplicate ids, over a count or length limit, or a bad `schema` or `compatible` ([Versioning](#versioning)). | No groups on that machine; the `i` tooltip lists the problems. |
| unsupported | `schema` is above `1` and `compatible` is missing or above `1`. | No groups on that machine; the `i` tooltip names the schema. |

A file Herdr cannot read, because it is over the size limit below or its machine is unreachable,
gets no status: the sidebar keeps the groups from the last good read.

Limits: the file is at most 1 MiB of UTF-8; 200 groups; per group 64 folders and 500 space ids;
a space id is at most 256 characters and a path at most 4096. Lengths count Unicode code points.
The JSON Schema states the same limits for tools: `x-maxBytes` (the file's UTF-8 bytes),
`maxItems`, `maxLength`, and the id `pattern` (including its 64-character cap).

## Versioning

`schema` names the format a file is written in; `compatible` names the oldest reader schema that
still reads it correctly. This reader is schema 1:

| File | This reader |
|---|---|
| `schema: 1` | Reads it as this page describes. |
| `schema` above 1, `compatible: 1` | Reads only the fields on this page. Its groups show, with the `i` note "written for schema N; showing what schema 1 understands". |
| `schema` above 1, `compatible` missing or above 1 | "unsupported". |
| `schema` not an integer of at least 1, or `compatible` not an integer from 1 to `schema` | "invalid". |

In a compatible read, the fields this page defines are checked as strictly as in a schema 1 file;
fields it does not define never cause a problem, at any level.

A change needs no new `schema` only when an old reader stays correct: a new optional field or
top-level key whose absence the old reader may assume, or a new value of a field whose unknown
values this page reads as absent (so far only `color`). Anything else (a new required field, a new
meaning or shape, a value an old reader would reject or misread) is a new `schema`; a file in it
sets `compatible` to the oldest schema that still reads it correctly, or leaves it out.

## Writing the file

- Write atomically: write a temporary file in the same directory, then rename it over
  `groups.json`.
- Write `"schema": 1` (it needs no `compatible`) until a later version of this page says otherwise.
- Keep group ids and order stable: ids remember folds, and the order is what people see.
- Prefer `folders` for projects and `spaces` for exceptions: ids change when a space is closed and
  opened again.

## Several writers

One file may have several writers on the same machine, for example an environment manager, your
own script and a coding agent. Each writer keeps the others' groups:

- **Mark your groups.** Put a field `x-<tool>` named after your tool in every group you write, for
  example `"x-my-tool": {}`; its value is your own data. A group without such a mark was written by
  hand.
- **Change only your groups.** Update or remove only groups with your mark. Keep every other group
  as it is, with all its fields and its place in the file. Add new groups after the existing ones.
- **Never take over a group.** If an id you want belongs to a group without your mark, choose
  another id; never adopt a group because its id, title or folders match.
- **Keep the rest of the file.** Keep top-level keys you do not use. `generator` names only the
  last writer; it never puts a file off limits.
- **Stay within the [limits](#errors) by shrinking your own groups** (or their `spaces` lists),
  never others.
- **Read, change, write atomically.** Just before the rename, check that the file is still what
  you read; if it changed, start again from the new file.

## With a coding agent

An agent can write the file directly or write a script that does. Give it this page and say how
to group, for example:

```
Read https://github.com/Dmitry-Borodin/herdr-grouped-spaces/blob/master/docs/groups-file.md, then update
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
