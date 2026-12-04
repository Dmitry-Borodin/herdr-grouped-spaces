# Check the Herdr update path and warn about a stale mod

## Goal

Updating to a new Herdr release is tested end to end, and the mod tells the user when it was built
for another Herdr version. Updating the mod is one command.

## Scope

- CI upgrade check (`scripts/herdr-upgrade-smoke.sh` and a job in `.github/workflows/`):
  - "From" is the base revision: its `.herdr-version`, mod and layout, installed with its own
    `install.sh`. "To" is the head: its pins, mod and layout.
  - Start the old app with the old mod, connect the remote machine (old core), fold a group and
    a machine so the store holds state; stop the app.
  - Replace the app with the new release in the same Herdr home, start it before reinstalling the
    mod: keep a screenshot of the old mod on the new app and pass if the window comes up (the
    result is recorded, not judged).
  - Run the head's `install.sh`: groups render, the folds survive, the remote machine with the old
    core still shows its groups.
  - Runs on pull requests that change `.herdr-version` and on `workflow_dispatch`; when "from"
    and "to" pins are equal it exits early with a notice.
- Version warning in the mod:
  - The mod records the app version it is built for, kept equal to the app pin in
    `.herdr-version` (`scripts/lint.mjs` checks it; `rebase-herdr.sh` updates it).
  - When `updates().app.version` is known and differs, the Spaces heading shows the existing
    `i` note: built for X, running Y, how to update. Grouping keeps working.
- `update.sh`: `git pull --ff-only`, then `./install.sh`.
- Docs: README "Updating" (order: core any time, app, then the mod at once; `update.sh`; the
  warning), RECIPE.md for the note, CONTRIBUTING.md for the new check.

## Steps

1. Implement; render tests for the warning; lint rule for the recorded version.
2. Local checks: `scripts/run-tests.sh`, `node scripts/lint.mjs`, shellcheck,
   `scripts/lint-workflows.sh`, the upgrade smoke from 0.1.18 (master before #19) to 0.1.20.
3. Review, then CI on the PR: CI, Cross-OS, the upgrade check by dispatch.

## Acceptance

- Upgrade check green 0.1.18 → 0.1.20 with screenshots: old mod on new app, after `install.sh`.
- The warning shows in a render test when versions differ and not when they match or are unknown.
- All PR checks green on the head.
