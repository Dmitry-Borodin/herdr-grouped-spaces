# Contributing

## Layout

- `mods/<name>/`: one Herdr mod per folder, with `mod.json` and `main.js`.
- `layouts/<name>.json`: layouts that use the mods.
- Tests: scripts under `tests/` (fixtures in `tests/**/fixtures/` are skipped) and `*.test.js` /
  `*.test.mjs` files anywhere, run with the Node.js built-in runner.
- `.herdr-version`: the Herdr release the mods are tested against.
- `base/<version>/`: pristine copies of Herdr's shipped `sheet-side` mod (the sidebar) and `main`
  layout. Never edit them; `scripts/rebase-herdr.sh <version>` adds a new one and merges its
  changes into the mod.
- `mods/grouped-spaces/` is a copy of every shipped `sheet-side` `.js` file plus hooks, today in
  `spaces.js` and `main.js` only: mark every change with `// grouped-spaces:`, leave the other
  copies byte-identical, and keep the grouping logic in `grouping.js` (no imports) and the
  update button in `update.js`. `files.json` lists the mod's files, sorted; the lint checks it.
- `layouts/main-grouped.json` is generated: run `node scripts/make-layout.mjs`, do not edit it.
- `docs/groups-file.md` is the public contract of the groups file; change it with the code.
- `tests/fixtures/writers/<writer>.json`: a typical file each known writer writes, naming its
  source; the tests read it on every pull request. A writer updates its fixture here by pull
  request before it changes its output.

## Run the checks locally

The scripts need Bash, `curl`, `jq` and Node.js (current LTS). The Herdr scripts run on Linux
x86_64, macOS on Apple silicon and Windows x86_64 (Git Bash, with `unzip`); the workflow lint needs
ShellCheck and runs on Linux. Downloads go to `.build/` (ignored by Git); nothing is
installed system-wide and nothing needs root.

```sh
scripts/run-tests.sh                 # node --test
node scripts/lint.mjs                # pristine base, generated layout, least privilege, markers
scripts/lint-workflows.sh            # actionlint, zizmor (offline unless GH_TOKEN is set), ShellCheck
scripts/scan-secrets.sh              # gitleaks over history and working tree

bin="$(scripts/herdr-install.sh install pinned .build/herdr)"
scripts/herdr-check.sh "$bin/herdr-app"           # herdr-app check on each mod
scripts/herdr-smoke.sh "$bin"                     # real window on Xvfb, each layout loads cleanly
scripts/herdr-remote-smoke.sh "$bin"              # the same window with a remote machine (Docker)
scripts/herdr-upgrade-smoke.sh origin/master       # update from master's release, mod and layout
```

`herdr-smoke.sh` needs `git` and Node.js, and on Linux `Xvfb` and a Vulkan driver (Mesa
`mesa-vulkan-drivers` provides a software one); on macOS and Windows the window opens on your
desktop. It installs with `install.sh` (and checks that it refuses a foreign layout), checks that
the mods and layouts load cleanly, opens spaces on throwaway Git checkouts and checks
`main-grouped` without and with a groups file. Last it takes the update button's path without a
click, on every system: the installed mod marked as built for another release, this checkout
served as the release for the running app from a local folder (the same setup as the upgrade
smoke's step 4, in `scripts/lib.sh`), and `herdr-app do grouped-spaces.update` until every file is
installed. Screenshots, logs and a `preview.png` candidate land in `.build/herdr-smoke/`; copy
that `preview.png` to the repository root when the sidebar's look changes.

`herdr-remote-smoke.sh` (Linux, needs Docker without sudo and OpenSSH) runs the same checks on a
throwaway container added as a remote machine over ssh, including the fallback with an invalid
file; output lands in `.build/herdr-remote/`.

`herdr-upgrade-smoke.sh FROM_REV` (Linux, needs what the remote smoke needs plus `xdotool`) takes
the update path: the base revision's pinned app and core with its mod and layout (its own
`install.sh`), a remote machine, a groups file on each machine, and this computer and a group
folded by clicks; then this checkout's app and core in the same Herdr home with the old mod (a
screenshot, judged only by the window coming up), then this checkout's `install.sh`: the groups,
the folds and the remote machine, still on the old core, must show. Last, the update button: the
installed mod is marked as built for another release, a local copy of this checkout is served as
the release for the running app (`file://` through the mod's test-only `update.releases`), and a
click must install it with the groups and folds intact. When both revisions pin the same release,
the old mod on the new app is skipped. The `Herdr upgrade` workflow runs it on pull requests that
change `.herdr-version`, `mods/grouped-spaces/update.js` or the script, from the base branch, and
by hand (`from` input). Output lands in `.build/herdr-upgrade/`.

The Herdr scripts use a throwaway home, so they never touch your own Herdr setup or keys.

## Herdr versions

Mods are tested against the release pinned in `.herdr-version`; CI runs that version on every pull
request, and on macOS and Windows for pull requests touching grouping or installation
(`.github/workflows/cross-os.yml`, an optional check, also runnable by hand). The latest release
runs daily on Linux, macOS and Windows; macOS and Windows skip a release and commit that already
passed this week. Scheduled failures open or comment on an issue; a
successful scheduled run closes it.

After a green daily or manual run, new app or core versions produce a draft
`Move to Herdr <app version>` PR on the reserved `bot/herdr-update` branch. App changes use
`scripts/rebase-herdr.sh`; both pins use `scripts/herdr-install.sh pin`, including core-only
changes. The secrets `HERDR_BOT_CLIENT_ID` and `HERDR_BOT_PRIVATE_KEY`, kept in the master-only
`bot` environment, belong to a GitHub App installed on this repository with
Contents and Pull requests write permissions. Its token lets PR CI start. Without these secrets,
CI reports the available release in an issue; rebase conflicts and update failures also open or
update an issue. Successful automation closes that issue. An existing branch with matching pins
and its PR are left untouched, and a missing PR is opened from that branch; a newer release
replaces the branch and resets the PR title and version line. Closing an unmerged bot PR declines
that app/core pair.
Preparation and publication share a job: we accept that downloaded upstream JavaScript runs
before the write token is created and could tamper with later steps.

`.github/workflows/herdr-upstream.yml` is manual only. It builds the public app and core sources
with the latest stable Rust and the Zig version from upstream's CI on Ubuntu 24.04, then runs the
existing mod check and window smoke test. The app `ref` and separate `core-ref` default to `master`. Build duration and source commits
appear in the job summary; screenshots and logs are artifacts.
Releases for the update button are tags: on a push to master that changes `.herdr-version`,
`.github/workflows/release-tag.yml` tags the commit `herdr-<app version>` unless that tag exists
(tags are never moved); run it by hand to tag the current pin. Fixes for the same Herdr release
reach users through `./update.sh`.
`.herdr-version` pins each component's linux-x86_64 archive in its third column and the other
targets' archives as `<target>=<sha256>` columns. To move to a newer release, replace the pins with
the output of `scripts/herdr-install.sh pin`, run the checks, and say in the pull request what
changed upstream.

## Pull requests

Keep each pull request to one change, describe how you checked it, and include a screenshot for
anything visible. Report security problems privately; see [SECURITY.md](SECURITY.md).
