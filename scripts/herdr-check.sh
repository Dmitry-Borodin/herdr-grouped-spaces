#!/usr/bin/env bash
# Validate every mod folder under mods/ with `herdr-app check`, plus what that check does not
# cover (mod.json must be a JSON object, layouts/*.json must parse). Every failure is reported,
# not only the first. Passes with a notice while the repository has no mods yet.
#
#   herdr-check.sh [path/to/herdr-app]    default: herdr-app on PATH
#
# herdr-core is taken only from the herdr-app directory (herdr-install.sh puts both there), so mods
# that call hc behave as in the app; the server they start stays inside a throwaway home.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app="${1:-herdr-app}"
cd "$ROOT"
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

command -v jq >/dev/null || die 'requires jq'
app="$(command -v "$app")" || die "herdr-app not found; run scripts/herdr-install.sh install pinned DIR"
printf 'Using %s\n' "$("$app" --version)"
# Only the app's own directory (herdr-install.sh puts herdr-core beside it) and system tools, so a
# mod that calls hc cannot reach another installed herdr-core.
PATH="$(dirname -- "$app"):/usr/bin:/bin"
export PATH

# The check runs the mod for real (a mod may call hc), so give it a throwaway home instead of the
# developer's own Herdr setup.
sandbox="$(mktemp -d)"
export HOME="$sandbox" HERDR_APP_HOME="$sandbox/herdr-app" XDG_RUNTIME_DIR="$sandbox/run"
export XDG_CONFIG_HOME="$sandbox/.config" XDG_DATA_HOME="$sandbox/.local/share"
export XDG_STATE_HOME="$sandbox/.local/state" XDG_CACHE_HOME="$sandbox/.cache"
unset DISPLAY WAYLAND_DISPLAY
# Set only after the sandbox environment is exported: a mod that calls hc starts a herdr-core
# server inside the sandbox, and the stop below can reach only that one.
cleanup() {
  if command -v herdr-core >/dev/null; then timeout 20 herdr-core server stop >/dev/null 2>&1 || true; fi
  rm -rf -- "$sandbox"
}
trap cleanup EXIT
mkdir -m 700 "$sandbox/run"

failures=0
fail() { annotate error "$1" "$2"; failures=$((failures + 1)); }

shopt -s nullglob
for layout in layouts/*.json; do
  jq -e 'type == "object"' "$layout" >/dev/null 2>&1 ||
    fail "$layout" 'layout is not a JSON object'
done

mods=(mods/*/)
if [ ${#mods[@]} -eq 0 ]; then
  annotate notice '' 'No mod folders under mods/ yet; nothing for herdr-app check to load.'
fi
for dir in "${mods[@]}"; do
  dir="${dir%/}"
  if [ ! -f "$dir/mod.json" ]; then
    fail "$dir" 'mod folder has no mod.json'
  elif ! jq -e 'type == "object"' "$dir/mod.json" >/dev/null 2>&1; then
    fail "$dir/mod.json" 'mod.json is not a JSON object'
  fi
  group "herdr-app check $dir"
  status=0
  timeout 60 "$app" check "$ROOT/$dir" || status=$?
  endgroup
  [ "$status" -eq 0 ] || fail "$dir" 'herdr-app check failed (see the log above)'
done

[ "$failures" -eq 0 ] || die "$failures problem(s) found"
printf 'Herdr checks passed (%d mod(s)).\n' "${#mods[@]}"
