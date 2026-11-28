#!/usr/bin/env bash
# Lint GitHub Actions workflows with actionlint (with ShellCheck for run: blocks) and zizmor, and
# the repository's shell scripts with ShellCheck. Reports every finding, not only the first tool's.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
# actionlint otherwise silently skips shell analysis when ShellCheck is absent.
command -v shellcheck >/dev/null || die 'requires shellcheck'
actionlint="$(scripts/pinned-tool.sh actionlint)"
zizmor="$(scripts/pinned-tool.sh zizmor)"
shopt -s nullglob
status=0
"$actionlint" -color .github/workflows/*.yml || status=$?
# Online audits (impostor commits, known-vulnerable actions) need a token; without one, as in
# most local runs, zizmor runs offline.
if [ -n "${GH_TOKEN:-}" ]; then
  "$zizmor" --no-progress .github/workflows || status=$?
else
  printf 'GH_TOKEN not set; running zizmor offline\n' >&2
  "$zizmor" --offline --no-progress .github/workflows || status=$?
fi
shellcheck -x scripts/*.sh || status=$?
exit "$status"
