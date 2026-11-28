# Contributing

## Layout

- `mods/<name>/`: one Herdr mod per folder, with `mod.json` and `main.js`.
- `layouts/<name>.json`: layouts that use the mods.
- Tests: `*.test.js` / `*.test.mjs` files (or files under `test/`) for the Node.js built-in runner.
- `.herdr-version`: the Herdr release the mods are tested against.

## Run the checks locally

The scripts need Bash, `curl`, `jq` and Node.js (current LTS). The Herdr scripts run on Linux
x86_64; the workflow lint needs ShellCheck. Downloads go to `.build/` (ignored by Git); nothing is
installed system-wide and nothing needs root.

```sh
scripts/run-tests.sh                 # node --test
scripts/lint-workflows.sh            # actionlint, zizmor and ShellCheck
scripts/scan-secrets.sh              # gitleaks over history and working tree

bin="$(scripts/herdr-install.sh install pinned .build/herdr)"
PATH="$bin:$PATH" scripts/herdr-check.sh          # herdr-app check on each mod
scripts/herdr-smoke.sh "$bin"                     # real window on Xvfb, each layout shown
```

`herdr-smoke.sh` needs `Xvfb` and a Vulkan driver (Mesa `mesa-vulkan-drivers` provides a software
one). Its screenshots and logs land in `.build/herdr-smoke/`. Both Herdr scripts use a throwaway
home, so they never touch your own Herdr setup.

## Herdr versions

Mods are tested against the release pinned in `.herdr-version`; CI runs that version on every pull
request. A weekly job also runs the latest release and opens an issue when it breaks. To move to a
newer release, replace the pin with the output of `scripts/herdr-install.sh pin`, run the checks,
and say in the pull request what changed upstream.

## Pull requests

Keep each pull request to one change, describe how you checked it, and include a screenshot for
anything visible. Report security problems privately; see [SECURITY.md](SECURITY.md).
