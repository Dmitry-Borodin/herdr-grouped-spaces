#!/usr/bin/env bash
# Run the Node.js built-in test runner. Passes with a notice while the repository has no tests.
# Dependencies are installed only when a package.json exists.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
if [ -f package.json ] && [ ! -d node_modules ]; then
  if [ -f package-lock.json ]; then npm ci --ignore-scripts; else die 'package.json without package-lock.json'; fi
fi
# The same file patterns `node --test` picks up by default.
tests="$(find . \( -name node_modules -o -name .git -o -name .build \) -prune -o -type f \
  \( -name '*.test.*' -o -name '*-test.*' -o -name '*_test.*' -o -name 'test-*.*' -o -name 'test.*' \
     -o -path '*/test/*' \) \( -name '*.js' -o -name '*.mjs' -o -name '*.cjs' \) -print | head -n1)"
if [ -z "$tests" ]; then
  annotate notice '' 'No Node.js test files yet; node --test has nothing to run.'
fi
node --test
