# Contributing

## Layout

- `mods/<name>/`: one Herdr mod per folder, with `mod.json` and `main.js`.
- `layouts/<name>.json`: layouts that use the mods.
- Tests: scripts under `tests/` (fixtures in `tests/**/fixtures/` are skipped) and `*.test.js` /
  `*.test.mjs` files anywhere, run with the Node.js built-in runner.
- `.herdr-version`: the Herdr release the mods are tested against.
- `base/<version>/`: pristine copies of Herdr's shipped `spaces` mod and `main` layout. Never edit
  them; `scripts/rebase-herdr.sh <version>` adds a new one and merges its changes into the mod.
- `mods/grouped-spaces/main.js` is the shipped `spaces` mod plus hooks: mark every change with
  `// grouped-spaces:` and keep the grouping logic in `grouping.js` (no imports).
- `layouts/main-grouped.json` is generated: run `node scripts/make-layout.mjs`, do not edit it.
- `docs/groups-file.md` is the public contract of the groups file; change it with the code.

## Run the checks locally

The scripts need Bash, `curl`, `jq` and Node.js (current LTS). The Herdr scripts run on Linux
x86_64; the workflow lint needs ShellCheck. Downloads go to `.build/` (ignored by Git); nothing is
installed system-wide and nothing needs root.

```sh
scripts/run-tests.sh                 # node --test
node scripts/lint.mjs                # pristine base, generated layout, least privilege, markers
scripts/lint-workflows.sh            # actionlint, zizmor (offline unless GH_TOKEN is set), ShellCheck
scripts/scan-secrets.sh              # gitleaks over history and working tree

bin="$(scripts/herdr-install.sh install pinned .build/herdr)"
scripts/herdr-check.sh "$bin/herdr-app"           # herdr-app check on each mod
scripts/herdr-smoke.sh "$bin"                     # real window on Xvfb, each layout loads cleanly
```

`herdr-smoke.sh` needs `Xvfb`, a Vulkan driver (Mesa `mesa-vulkan-drivers` provides a software
one), `git` and Node.js. It checks that the mods and layouts load without errors, opens spaces on
throwaway Git checkouts, shows `main-grouped` without and with a groups file, and checks the grouped
order. Its screenshots, logs and a `preview.png` candidate land in `.build/herdr-smoke/`; copy that
`preview.png` to the repository root when the sidebar's look changes. Both Herdr scripts use a throwaway
home, so they never touch your own Herdr setup.

## Herdr versions

Mods are tested against the release pinned in `.herdr-version`; CI runs that version on every pull
request. A weekly job also runs the latest release and opens an issue when it breaks. To move to a
newer release, replace the pin with the output of `scripts/herdr-install.sh pin`, run the checks,
and say in the pull request what changed upstream.

## Pull requests

Keep each pull request to one change, describe how you checked it, and include a screenshot for
anything visible. Report security problems privately; see [SECURITY.md](SECURITY.md).
