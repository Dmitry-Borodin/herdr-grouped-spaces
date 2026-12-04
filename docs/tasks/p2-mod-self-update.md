# Update the mod from a button

## Goal

After Herdr updates itself, the user updates Grouped Spaces with one click in the sidebar: no
terminal, no restart. Works on Linux, macOS and Windows.

## Decisions

- The mod looks for an update only when the running app differs from `BUILT_FOR`; otherwise it
  makes no network request. Fixes for the same Herdr version still come through `./update.sh`.
- The user clicks; nothing installs on its own.
- With no release for the running app yet, the installed mod keeps working and the note says a
  matching release is not out yet.

## Scope

- Releases: a tag `herdr-<app version>` marks the mod release for that Herdr app. A workflow on
  push to master tags the commit when the app pin in `.herdr-version` changes (and once for the
  current pin, 0.1.20, when this task merges).
- In the mod, when `updates().app.version` differs from `BUILT_FOR`:
  - look up the release for the running app: the mod's files at tag `herdr-<running>` on
    raw.githubusercontent.com (no tag: "no release for Herdr Y yet"), via `curl` through `exec`
    (curl ships with macOS, Windows 10+ and Linux); no git or bash on the user's machine;
  - the existing `i` note becomes a button "Update Grouped Spaces for Herdr Y";
  - on click: download the release's mod files and `layouts/main-grouped.json`, check them with
    `herdr-app check` in a staging folder, then write them over the installed copy (the mod's own
    folder, wherever it is installed, and the layout); Herdr's hot reload applies them;
  - on any error the installed files stay as they were and the note shows the error;
  - never runs under `checking()`.
- The release lists its files (one small list file in the mod folder, kept equal to the folder
  by lint), so a release can add or drop files.
- Tests: render tests for the note and button states; a unit test for the update flow with a fake
  `exec`/file layer.
- CI: the upgrade smoke installs the old revision, moves the app, clicks the button and checks the
  new mod is installed with folds and groups intact. Downloads come from a local copy through a
  test-only override of the release base URL.
- Docs: README "Updating" (the button first, `update.sh` for the terminal), the network access
  (GitHub, only on a version mismatch) in README and the gallery description, RECIPE.md.

## Steps

1. Implement; unit and render tests; lint for the file list.
2. Local checks: run-tests, lint, shellcheck, lint-workflows, upgrade smoke from 616f7ee.
3. Review, then CI on the PR and Cross-OS; dispatch the upgrade check after merge.

## Acceptance

- Upgrade smoke green with the button path; screenshots of the button and of the updated mod.
- No network request when the versions match (test).
- All PR checks green on the head.
