# shellcheck shell=bash
# Shared helpers for scripts/*.sh. Source it; do not run it.

die() { printf '%s: %s\n' "${0##*/}" "$*" >&2; exit 1; }

# annotate <notice|warning|error> <file or ''> <message>
# A GitHub annotation in Actions, a plain line elsewhere.
annotate() {
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    printf '::%s%s::%s\n' "$1" "${2:+ file=$2}" "$3"
  else
    printf '%s: %s%s\n' "$1" "${2:+$2: }" "$3" >&2
  fi
}

group() { if [ -n "${GITHUB_ACTIONS:-}" ]; then printf '::group::%s\n' "$*"; else printf '== %s\n' "$*"; fi; }
endgroup() { if [ -n "${GITHUB_ACTIONS:-}" ]; then printf '::endgroup::\n'; fi; }
