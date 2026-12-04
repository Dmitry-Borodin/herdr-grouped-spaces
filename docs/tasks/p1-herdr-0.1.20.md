# Move to Herdr app 0.1.20 and core 0.1.23

## Goal

Grouped Spaces is tested against and pinned to Herdr app 0.1.20 and core 0.1.23, and looks like
Herdr's current `main` layout: the shipped window with only the spaces list grouped.

## Scope

- Pins: `.herdr-version` from `scripts/herdr-install.sh pin` (app 0.1.20, core 0.1.23).
- Herdr 0.1.19 replaced the `main` layout: its sidebar is now the `sheet-side` mod (`part: top`,
  `spaces`, `agents`, `foot`); the space list lives in `sheet-side/spaces.js` (class `SpaceList`).
  The old `spaces` mod is still shipped but no longer in `main`.
- Rebase the mod onto the shipped `sheet-side` mod: `mods/grouped-spaces/` becomes a copy of the
  shipped `sheet-side` files it needs, with the existing grouping hooks (marked `grouped-spaces:`)
  ported into its `SpaceList`; `grouping.js` stays as is. `main-grouped` is the new `main` with only
  node `spaces` showing `grouped-spaces`, without props: the mod defaults to the spaces part, and
  Herdr keys a mod's saved state by its props, so folds saved with 0.1.18 stay.
- `base/0.1.20/` holds the pristine shipped files; `base/0.1.18/` is removed.
- Tooling follows: `rebase-herdr.sh`, `make-layout.mjs`, `lint.mjs`, the render test, the smoke
  scripts' pixel boxes, `.github/workflows/cross-os.yml` paths, `install.sh` if needed.
- Docs: README provenance table and file notes, RECIPE.md (what you see, hooks, art),
  CONTRIBUTING.md, `preview.png` from the smoke run.
- Behavior in RECIPE.md stays: groups, folding, note, order saving, drag rules, remote machines,
  rail. Styling of group headers follows the new sidebar's look.

## Steps

1. Port the mod, layout and tooling; update docs and preview.
2. Local checks: `scripts/run-tests.sh`, `node scripts/lint.mjs`, shellcheck, `herdr-check.sh`,
   `herdr-smoke.sh` and `herdr-remote-smoke.sh` on the pinned release.
3. Review, then CI on the PR: CI (pinned), Cross-OS (macOS, Windows), Herdr latest on the branch.

## Acceptance

- All checks in steps 2 and 3 green on the PR head; screenshots show the new Herdr look with
  group headers, the note and the rail.
- `scripts/rebase-herdr.sh` works for the next app release from the new base.

## Status

In progress on branch `herdr-0.1.20`, stacked on PR #18 (remote smoke fix for core 0.1.23).
