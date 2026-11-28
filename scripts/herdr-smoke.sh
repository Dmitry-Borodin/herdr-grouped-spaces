#!/usr/bin/env bash
# Open the real Herdr window on a virtual X display with a throwaway home holding this
# repository's mods/ and layouts/, switch to each repository layout and fail if Herdr reports
# errors from files or mods. Saves a screenshot per layout. Needs Xvfb and a software Vulkan
# driver (Mesa lavapipe), herdr-app and herdr-core. It proves that the mods and layouts load
# without errors; it does not check what they show.
#
#   herdr-smoke.sh BIN_DIR [OUT_DIR]   BIN_DIR from herdr-install.sh; OUT_DIR gets screenshots
#                                      and logs (default: .build/herdr-smoke)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib.sh
. "$ROOT/scripts/lib.sh"
bin="$(cd "${1:?usage: herdr-smoke.sh BIN_DIR [OUT_DIR]}" && pwd)"
out="${2:-$ROOT/.build/herdr-smoke}"
app="$bin/herdr-app"
if [ ! -x "$app" ] || [ ! -x "$bin/herdr-core" ]; then die "herdr-app and herdr-core expected in $bin"; fi
command -v Xvfb >/dev/null || die 'requires Xvfb'
command -v jq >/dev/null || die 'requires jq'
command -v timeout >/dev/null || die 'requires timeout'
mkdir -p "$out"
out="$(cd "$out" && pwd)"

sandbox="$(mktemp -d)"
xvfb_pid='' app_pid=''
export HOME="$sandbox" HERDR_APP_HOME="$sandbox/herdr-app" XDG_RUNTIME_DIR="$sandbox/run"
export XDG_CONFIG_HOME="$sandbox/.config" XDG_DATA_HOME="$sandbox/.local/share"
export XDG_STATE_HOME="$sandbox/.local/state" XDG_CACHE_HOME="$sandbox/.cache"
# Only the binaries under test and system tools: the app must not fall back to another installed
# herdr-core.
export PATH="$bin:/usr/bin:/bin"
unset WAYLAND_DISPLAY
# Set only after the sandbox environment is exported, so the stop below can only reach the core
# this run started inside the sandbox, never the developer's own.
cleanup() {
  timeout 20 "$bin/herdr-core" server stop >/dev/null 2>&1 || true
  [ -z "$app_pid" ] || kill "$app_pid" 2>/dev/null || true
  [ -z "$xvfb_pid" ] || kill "$xvfb_pid" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -rf -- "$sandbox"
}
trap cleanup EXIT
mkdir -m 700 "$sandbox/run"

# Personal mods and layouts go in before the first start, as a person would install them.
shopt -s nullglob
mkdir -p "$HERDR_APP_HOME/mods" "$HERDR_APP_HOME/layouts"
mods=("$ROOT"/mods/*/)
layouts=("$ROOT"/layouts/*.json)
for dir in "${mods[@]}"; do cp -R -- "${dir%/}" "$HERDR_APP_HOME/mods/"; done
for file in "${layouts[@]}"; do cp -- "$file" "$HERDR_APP_HOME/layouts/"; done
if [ ${#mods[@]} -eq 0 ] && [ ${#layouts[@]} -eq 0 ]; then
  annotate notice '' 'No mods/ or layouts/ yet; only checking that the shipped Herdr window opens.'
fi

Xvfb -displayfd 9 -screen 0 1280x800x24 -nolisten tcp 9>"$sandbox/display" >"$out/xvfb.log" 2>&1 &
xvfb_pid=$!
for _ in $(seq 50); do [ -s "$sandbox/display" ] && break; sleep 0.1; done
[ -s "$sandbox/display" ] || die "Xvfb did not start (see $out/xvfb.log)"
DISPLAY=":$(tr -d '[:space:]' <"$sandbox/display")"
export DISPLAY

"$app" >"$out/herdr-app.log" 2>&1 &
app_pid=$!

# Every call to the running window is bounded, and every wait has a deadline, so a hung app or a
# missing core fails within about a minute with the diagnostics below.
# status_json [deadline]: one status call, cut short at the deadline (in $SECONDS) if one is given.
status_json() {
  local limit=20
  if [ -n "${1:-}" ] && [ $(($1 - SECONDS)) -lt "$limit" ]; then limit=$(($1 - SECONDS)); fi
  [ "$limit" -gt 0 ] || return 1
  timeout "$limit" "$app" status 2>>"$out/status.log"
}

deadline=$((SECONDS + 60))
until status_json "$deadline" >"$sandbox/status.json"; do
  kill -0 "$app_pid" 2>/dev/null || { cat "$out/herdr-app.log" >&2; die 'herdr-app exited during start'; }
  if [ "$SECONDS" -ge "$deadline" ]; then
    cat "$out/herdr-app.log" "$out/status.log" >&2
    die 'herdr-app window did not answer status within 60 s'
  fi
  sleep 1
done

failures=0
# verify <layout name>: wait until it shows, let mods settle, then require no reported errors.
verify() {
  local name="$1" shown='' deadline=$((SECONDS + 30))
  group "layout $name"
  while :; do
    status_json "$deadline" >"$sandbox/status.json" || true
    shown="$(jq -r '.layout // empty' "$sandbox/status.json" 2>/dev/null || true)"
    [ "$shown" = "$name" ] && break
    [ "$SECONDS" -lt "$deadline" ] || break
    sleep 1
  done
  sleep 3 # async mod work (timers, first data) reports errors shortly after the first frame
  status_json >"$sandbox/status.json" || true
  shown="$(jq -r '.layout // empty' "$sandbox/status.json" 2>/dev/null || true)"
  cp -- "$sandbox/status.json" "$out/status-$name.json"
  cat "$sandbox/status.json"
  timeout 20 "$app" shot "$out/shot-$name.png" >/dev/null || annotate warning '' "no screenshot for layout $name"
  endgroup
  if [ "$shown" != "$name" ]; then
    annotate error "layouts/$name.json" "Herdr did not show layout $name (shows '${shown:-nothing}')"
    failures=$((failures + 1))
  elif ! jq -e '.errors | type == "array"' "$sandbox/status.json" >/dev/null 2>&1; then
    annotate error "layouts/$name.json" "Herdr status for layout $name has no errors list; cannot confirm it loaded cleanly"
    failures=$((failures + 1))
  elif ! jq -e '.errors | length == 0' "$sandbox/status.json" >/dev/null; then
    annotate error "layouts/$name.json" "Herdr reports errors with layout $name: $(jq -c '.errors' "$sandbox/status.json")"
    failures=$((failures + 1))
  fi
}

verify main
for file in "${layouts[@]}"; do
  name="$(basename -- "$file" .json)"
  result="$(timeout 20 "$app" 'do' layout.switch "$(jq -cn --arg name "$name" '{name: $name}')" 2>&1)" || {
    annotate error "layouts/$name.json" "layout.switch $name failed: $result"
    failures=$((failures + 1))
    continue
  }
  verify "$name"
done

for file in "$HERDR_APP_HOME"/*.error "$HERDR_APP_HOME"/layouts/*.error; do
  annotate error '' "Herdr wrote ${file#"$HERDR_APP_HOME"/}: $(head -c 2000 "$file")"
  failures=$((failures + 1))
done

# Errors thrown later from mod timers and async work reach only the log, not status. Any ERROR
# line fails the run unless it is listed here as known harmless on a virtual display.
log_allowlist='Found no xinput mouse pointers'
sed 's/\x1b\[[0-9;]*m//g' "$out/herdr-app.log" >"$sandbox/app.log"
log_errors="$(grep ' ERROR ' "$sandbox/app.log" | grep -vF "$log_allowlist" | sort -u -k3 | head -n 20 || true)"
if [ -n "$log_errors" ]; then
  annotate error '' "Errors in the Herdr log: $(printf '%s' "$log_errors" | tr '\n' ' ')"
  failures=$((failures + 1))
fi

[ "$failures" -eq 0 ] || die "$failures problem(s) found; screenshots and logs in $out"
printf 'Herdr window loaded without errors (%d layout(s), %d mod(s)); screenshots in %s\n' \
  "${#layouts[@]}" "${#mods[@]}" "$out"
