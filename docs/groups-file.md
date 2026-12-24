# The groups file (schema 1)

The groups file is Grouped Spaces' public contract: any tool, script or person may write it, and
the mod only reads it. This page is the whole format; the [JSON Schema](groups.schema.json)
describes it for editors and validators.

## Where it lives

```
$HOME/.config/herdr-grouped-spaces/groups.json
```

There is one file **per machine**, on the machine that owns the spaces: this computer's file groups
this computer's spaces, and a remote machine's file (connected with `hc machine add`) groups the
spaces on that machine. `$HOME` is the home of the account Herdr runs under there (on Windows the
profile folder); `XDG_CONFIG_HOME` is ignored. The mod reads the file again when that machine's
spaces change and every minute while Herdr's window is in front. The mod saves the order only
while every machine with a space is ready; it catches up when a machine is back.

## Example

```json
{
  "schema": 1,
  "groups": [
    {
      "id": "acme",
      "title": "Acme",
      "color": "ansi4",
      "main": "/srv/work/acme/src",
      "folders": ["/srv/work/acme"],
      "spaces": ["3f9c2a"],
      "x-my-tool": {}
    },
    { "id": "tools", "folders": ["/home/dev/tools"] }
  ]
}
```

## Fields

Top level: `schema`, the integer `1`, and `groups`, an array of groups shown in this order. Other
top-level keys are ignored.

A group:

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | `[A-Za-z0-9._-]{1,64}`, unique in the file. It also remembers whether the group is folded. |
| `title` | no | What the header shows (its first 80 characters). Default: `id`. |
| `color` | no | The header's mark: `#rrggbb` or a Herdr theme color name such as `ansi4` or `accent` (`ansi1` to `ansi6` are drawn as on the spaces' own marks, which follow Settings › Look › Space marks). Anything else gives the dim mark. |
| `main` | no | The project's main checkout, a path; its space comes first in the group. Default: the first of `folders`. |
| `folders` | one of these two | Paths. A space belongs to the group when its folder is one of them or inside one. |
| `spaces` | one of these two | Space ids as `herdr-app ls` shows them; on a remote machine with or without the `<machine>/` prefix. |

Every group needs at least one folder or space. Unknown fields are ignored at every level; names
starting with `x-` are writers' own data.

Paths are absolute: `/srv/acme`, `C:\work\acme` or `C:/work/acme`, `\\server\share\acme`; no `~`.
Write them as Herdr reports a space's folder: symlinks are not resolved. Trailing slashes are
ignored. Windows forms compare with `\` and `/` alike and ignore case; POSIX paths are compared
exactly.

## Which group a space joins

For each space, the first rule that matches wins:

1. **Space id:** a group lists the space's id in `spaces`. An id in two groups goes to the
   earlier one.
2. **Folder:** the space's folder (the one Herdr opened it in) is one of a group's `folders` or
   inside one, by whole path segments: `/srv/acme` holds `/srv/acme/src` but not `/srv/acme-old`.
   The longest matching folder wins; on a tie, the earlier group.
3. **Worktree repo:** for a linked Git worktree that rule 2 did not place, rule 2 on its
   repository's Git directory, so a worktree under `~/.herdr/worktrees/` joins its repository's
   group. Git is asked where the space's first terminal is now.

A worktree nested under an open checkout always stays with that checkout. Inside a group the main
checkout comes first, then other repositories and folders, then worktrees whose checkout is not
open. Groups without spaces are hidden; spaces in no group follow the groups. A space named
`<title>/x`, or `<name of the main checkout's space>/x`, shows as `x` under its header.

## Errors

A dim `i` beside the sidebar's `+` explains what is not shown.

| Case | What the sidebar shows |
|---|---|
| No file | No groups. The note names the path, only when no machine has a file. |
| Not JSON, not an object, `schema` not `1`, or `groups` not an array | No groups on that machine; the note says why. |
| A group that is not an object, has no valid id, repeats an earlier group's id, or has no folder or space | The other groups; the note lists the skipped ones. |
| A field or list entry of the wrong kind | The group, read as if it were absent. |
| A file Herdr cannot read (over 1 MiB, not UTF-8, no access) | The groups from the last good read; the note gives Herdr's error. On a remote machine Herdr reports such a file as missing. |

## Versioning

The contract is this page, the [JSON Schema](groups.schema.json) and the file's location; the
mod's code, such as `grouping.js`, is not part of it. Readers ignore what they do not know, so a
new optional field needs no new `schema`. A change an old reader would misread is a new `schema`,
which this version does not read. A reader that learns schema N+1 keeps reading schema N.

## Writing the file

- Write `"schema": 1`, in UTF-8, at most 1 MiB.
- Write atomically: a temporary file in the same directory, then rename it over `groups.json`.
- Keep group ids and order stable: ids remember folds, and the order is what people see.
- Prefer `folders` for projects and `spaces` for exceptions: ids change when a space is closed and
  opened again.

## Several writers

One file may have several writers on the same machine, for example an environment manager, a
script and a coding agent:

1. A tool that rewrites the file on its own marks every group it writes with a field
   `x-<tool>`, a name fixed in its code, and changes only groups with its mark.
2. Keep everything else as it is: copy every group you do not own as its original JSON text,
   unchanged and in its original place, not parsed and written out again (that would turn a
   `1.0` into `1`). Keep top-level keys. Add new groups after the existing ones.
3. If an id you want is taken by another group, choose another id.
4. If the file is not a JSON object with `"schema": 1` and a `groups` array, do not write it; say
   so instead.
5. Read the file, then read it again just before the rename: if it changed since your first read,
   start again from the new content (or give up) instead of writing over it. This narrows the race
   but does not close it: writers that can run at the same time must take turns. Write
   atomically, and make a second run with nothing new change nothing.

A group without a tool's mark is the person's. The person, or an agent on their request, may
change any group; an agent asked once updates groups by id and needs no mark. A person who edits
a tool's group by hand and wants the edit kept removes the tool's mark.

## With a coding agent

An agent can write the file directly or write a script that does. Give it this page and say how
to group, for example:

```
Read https://raw.githubusercontent.com/Dmitry-Borodin/herdr-grouped-spaces/master/docs/groups-file.md,
then update the groups file on this machine: one group per project folder under /srv/work.
Keep the other groups.
```
