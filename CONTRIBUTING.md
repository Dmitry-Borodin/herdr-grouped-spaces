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
```

`herdr-smoke.sh` needs `git` and Node.js, and on Linux `Xvfb` and a Vulkan driver (Mesa
`mesa-vulkan-drivers` provides a software one); on macOS and Windows the window opens on your
desktop. It checks that the mods and layouts load without errors, opens spaces on throwaway Git
checkouts, shows `main-grouped` without and with a groups file, and checks the grouped order (on
Windows with a file that lists space ids, since its folders are POSIX paths). Its screenshots, logs
and a `preview.png` candidate land in `.build/herdr-smoke/`; copy that `preview.png` to the
repository root when the sidebar's look changes.

`herdr-remote-smoke.sh` (Linux, needs Docker without sudo and OpenSSH) checks the remote machine
path: a throwaway container runs sshd (key-only, a non-root user) and the same verified
`herdr-core`; the window adds it with `hc machine add user@127.0.0.1:<port>`, opens spaces on Git
checkouts there and reads the groups file from the remote user's home. It checks the flat order
without a file, the grouped order and group headers with one, the fallback and the `i` note with
an invalid one, and that this computer stays flat; output lands in `.build/herdr-remote/`. ssh runs
through a wrapper with the sandbox's own key, config and known_hosts.

The Herdr scripts use a throwaway home, so they never touch your own Herdr setup or keys.

## Herdr versions

Mods are tested against the release pinned in `.herdr-version`; CI runs that version on every pull
request. Weekly jobs also run the latest release on Linux and the pinned release on macOS and
Windows (`.github/workflows/cross-os.yml`, also runnable by hand), and open an issue when they break.
`.herdr-version` pins each component's linux-x86_64 archive in its third column and the other
targets' archives as `<target>=<sha256>` columns. To move to a newer release, replace the pins with
the output of `scripts/herdr-install.sh pin`, run the checks, and say in the pull request what
changed upstream.

## Pull requests

Keep each pull request to one change, describe how you checked it, and include a screenshot for
anything visible. Report security problems privately; see [SECURITY.md](SECURITY.md).
