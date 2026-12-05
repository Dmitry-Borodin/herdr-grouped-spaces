# Keep the groups file contract with Subyard in this repository

## Goal

The groups file contract (`docs/groups-file.md`, `docs/groups.schema.json`) is the only thing
other writers depend on, and every pull request here proves the mod still reads what Subyard
writes.

## Scope

- `docs/groups-file.md`, Versioning: a reader that learns schema N+1 keeps reading schema N; the
  file location is part of the contract; `grouping.js` and other mod code are not part of it.
- `tests/fixtures/writers/subyard.json`: a typical file Subyard writes (groups with
  `x-subyard`, a foreign group, a hashed id), taken from Subyard's tests
  (`config/profiles/herdr/cmd/herdr-profile/groups_test.go` in Subyard/Subyard) until Subyard
  publishes its golden file; the fixture names its source.
- A test in `tests/grouping.test.mjs`: the fixture validates against `docs/groups.schema.json`
  shape rules the tests already use, and `parseGroups` returns it with no problems and the
  expected groups.
- `CONTRIBUTING.md`: writer fixtures live in `tests/fixtures/writers/`; a writer updates its
  fixture here by pull request before it changes its output.

## Acceptance

- `scripts/run-tests.sh` and `node scripts/lint.mjs` pass; the new test fails if the reader
  stops accepting the fixture.
- PR checks green.
