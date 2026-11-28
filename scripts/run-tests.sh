#!/usr/bin/env bash
# Run the Node.js built-in test runner on every test file. Passes with a notice while the
# repository has no tests; any failing test fails the run.
# Dependencies are installed only when a package.json exists.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
if [ -f package.json ] && [ ! -d node_modules ]; then
  if [ -f package-lock.json ]; then npm ci --ignore-scripts; else die 'package.json without package-lock.json'; fi
fi
# Node's default test patterns plus every script under tests/ (except tests/**/fixtures/), passed
# as explicit files so the set is the same on every Node version.
# A read loop, not mapfile: macOS ships Bash 3.2.
tests=()
while IFS= read -r file; do tests+=("$file"); done < <(find . \( -name node_modules -o -name .git -o -name .build -o -path './tests/fixtures' -o -path './tests/*/fixtures' \) -prune \
  -o -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.cjs' \) \
  \( -name '*.test.*' -o -name '*-test.*' -o -name '*_test.*' -o -name 'test-*.*' -o -name 'test.*' \
     -o -path '*/test/*' -o -path './tests/*' \) -print | LC_ALL=C sort)
if [ ${#tests[@]} -eq 0 ]; then
  annotate notice '' 'No Node.js test files yet; node --test has nothing to run.'
  exit 0
fi
node --test "${tests[@]}"
