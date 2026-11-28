#!/usr/bin/env bash
# Scan the whole Git history and the working tree (including untracked files) for secrets with
# gitleaks. Findings are redacted in the output.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
gitleaks="$(scripts/pinned-tool.sh gitleaks)"
status=0
"$gitleaks" git --no-banner --redact --verbose . || status=$?
"$gitleaks" dir --no-banner --redact --verbose . || status=$?
exit "$status"
