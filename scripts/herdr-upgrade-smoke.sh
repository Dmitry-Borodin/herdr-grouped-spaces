#!/usr/bin/env bash
# The Herdr update path, end to end, as a person takes it: from the release, mod and layout of a
# base revision to those of this checkout, in one throwaway Herdr home. A Docker container is the
# remote machine (as in herdr-remote-smoke.sh) and keeps the base revision's herdr-core throughout.
#
#   1. From: the base revision's pinned app and core, its mod and layout installed with its own
#      install.sh; the remote machine connected, a groups file on each machine, this computer's
#      section and the remote Acme group folded by clicks, so the mod's store holds them. The app
#      and the local core stop.
#   2. This checkout's pinned app and core start in the same home with the old mod: the screenshot
#      is kept and only the window coming up is checked.
#   3. This checkout's install.sh: main-grouped shows without errors, the remote machine still shows
#      its groups in the grouped order, and both folds are still there.
#   4. The update button: the installed mod marked as built for another Herdr release, a local
#      release of this checkout for the running app served through the mod's test-only release
#      URL (localStorage "update.releases"); a click installs it, with the groups and folds intact.
#
# When the base revision pins the same app and core, step 2 is skipped. Linux only.
# Needs what herdr-remote-smoke.sh needs, plus xdotool for the clicks.
#
#   herdr-upgrade-smoke.sh FROM_REV [OUT_DIR]   FROM_REV: a commit of this repository; OUT_DIR gets
#                                               screenshots and logs (default: .build/herdr-upgrade)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib.sh
. "$ROOT/scripts/lib.sh"
from_rev="${1:?usage: herdr-upgrade-smoke.sh FROM_REV [OUT_DIR]}"
out="${2:-$ROOT/.build/herdr-upgrade}"
[ "$(uname -s)" = Linux ] || die 'Linux only'
for tool in Xvfb docker ssh ssh-keygen xdotool; do command -v "$tool" >/dev/null || die "requires $tool"; done
docker info >/dev/null 2>&1 || die 'requires a Docker daemon this user can reach'
jq_bin="$(command -v jq)" || die 'requires jq'
git_bin="$(command -v git)" || die 'requires git'
node="$(command -v node)" || die 'requires node'
ssh_bin="$(command -v ssh)" docker_bin="$(command -v docker)" xdotool_bin="$(command -v xdotool)"
jq() { "$jq_bin" "$@"; }
git() { "$git_bin" "$@"; }
docker() { "$docker_bin" "$@"; }
xdotool() { "$xdotool_bin" "$@"; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"
MACHINE=e2e-remote

sandbox="$(make_sandbox)"
tag="herdr-grouped-spaces-e2e-upgrade:${sandbox##*.}"
tag="$(printf '%s' "$tag" | tr '[:upper:]' '[:lower:]')"
container='' xvfb_pid='' app_pid='' sandboxed=''
cleanup() {
  [ -z "$sandboxed" ] || with_timeout 20 hc server stop >/dev/null 2>&1 || true
  [ -z "$app_pid" ] || kill "$app_pid" 2>/dev/null || true
  [ -z "$xvfb_pid" ] || kill "$xvfb_pid" 2>/dev/null || true
  stop_remote
  wait 2>/dev/null || true
  remove_sandbox "$sandbox"
}
trap cleanup EXIT

# The base revision's tree, and the releases both pin.
old="$sandbox/from"
mkdir "$old"
git -C "$ROOT" archive "$from_rev" | tar -x -C "$old" || die "cannot read revision $from_rev"
pins() { awk '!/^#/ && ($1 == "app" || $1 == "core") { printf "%s%s %s", sep, $1, $2; sep = ", " }' "$1/.herdr-version"; }
from_pins="$(pins "$old")" to_pins="$(pins "$ROOT")"
same_pins=''
if [ "$from_pins" = "$to_pins" ]; then
  annotate notice .herdr-version "$from_rev pins the same Herdr release ($to_pins); no app update to check"
  same_pins=1
fi
printf 'From %s: %s\nTo this checkout: %s\n' "$from_rev" "$from_pins" "$to_pins"
old_bin="$("$old/scripts/herdr-install.sh" install pinned "$ROOT/.build/herdr")"
new_bin="$("$ROOT/scripts/herdr-install.sh" install pinned "$ROOT/.build/herdr")"

sandbox_env "$sandbox"
sandboxed=1
unset SSH_AUTH_SOCK WAYLAND_DISPLAY
# As in herdr-remote-smoke.sh: only the sandbox's ssh config, git, the binaries under test and
# system tools.
mkdir -p "$sandbox/bin"
ln -s "$git_bin" "$sandbox/bin/git"
printf '#!/bin/sh\nexec %q -F %q "$@"\n' "$ssh_bin" "$sandbox/ssh/config" >"$sandbox/bin/ssh"
chmod +x "$sandbox/bin/ssh"
PATH="$sandbox/bin:$old_bin:$(system_path)"
export PATH
private_dir "$sandbox/run"
private_dir "$sandbox/ssh"

group "Remote machine: container with sshd and herdr-core from $from_rev"
start_remote "$old_bin/herdr-core"
endgroup

mkdir -p "$HERDR_APP_HOME"
"$old/install.sh" --no-switch >"$out/install-from.log" 2>&1 || { cat "$out/install-from.log" >&2; die "install.sh of $from_rev failed"; }
for rc in .bashrc .bash_profile; do printf '%s\n' "PS1='\\w \\\$ '" >"$HOME/$rc"; done
export SHELL=/bin/bash
printf '{"frame.welcomed":"skipped"}\n' >"$HERDR_APP_HOME/shared.json"

Xvfb -displayfd 9 -screen 0 1280x800x24 -nolisten tcp 9>"$sandbox/display" >"$out/xvfb.log" 2>&1 &
xvfb_pid=$!
for _ in $(seq 50); do [ -s "$sandbox/display" ] && break; sleep 0.1; done
[ -s "$sandbox/display" ] || die "Xvfb did not start (see $out/xvfb.log)"
DISPLAY=":$(tr -d '[:space:]' <"$sandbox/display")"
export DISPLAY

status_json() { with_timeout 20 herdr-app status 2>>"$out/status.log"; }
do_cmd() { with_timeout 20 herdr-app 'do' "$1" "$2"; }
# start_app <label>: the core and window of the herdr-app and hc first on PATH; log to
# herdr-app-<label>.log. The core starts here, so it runs the ssh wrapper (herdr-remote-smoke.sh).
start_app() {
  with_timeout 30 hc server start >"$out/core-start-$1.log" 2>&1 || { cat "$out/core-start-$1.log" >&2; die 'hc server start failed'; }
  herdr-app >"$out/herdr-app-$1.log" 2>&1 &
  app_pid=$!
  local deadline=$((SECONDS + 60))
  until status_json >"$out/status-$1.json"; do
    kill -0 "$app_pid" 2>/dev/null || { cat "$out/herdr-app-$1.log" >&2; die "herdr-app exited during start ($1)"; }
    [ "$SECONDS" -lt "$deadline" ] || { cat "$out/herdr-app-$1.log" "$out/status.log" >&2; die "herdr-app window did not answer status within 60 s ($1)"; }
    sleep 1
  done
  printf 'Started %s and %s\n' "$(herdr-app --version)" "$(hc --version)"
}
# stop_app: close the window and stop the local core, as before replacing them.
stop_app() {
  kill "$app_pid"
  wait "$app_pid" 2>/dev/null || true
  app_pid=''
  with_timeout 20 hc server stop >/dev/null 2>&1 || true
}

failures=0
fail() { annotate error "${2:-}" "$1"; failures=$((failures + 1)); }
shot() { with_timeout 20 herdr-app shot "$out/shot-$1.png" >/dev/null || fail "no screenshot for $1"; }

# Group colors nothing else in the window uses: Acme and Website on the remote machine, Tools on
# this computer.
acme_color='#3b6fd8' website_color='#2f9e6e' tools_color='#c8327a'
# marks <label>: where each group's mark is drawn in that screenshot, {color: [x, y, w, h] | null}.
marks() { "$node" "$ROOT/scripts/png-tool.mjs" bounds "$out/shot-$1.png" "$acme_color" "$website_color" "$tools_color"; }
# click <x> <y>: a left click in the window, as a person makes it.
click() { xdotool mousemove --sync "$1" "$2" click 1; sleep 1; }
# order <machine or ''>: the space names of that machine, in the window's order.
order() { with_timeout 20 herdr-app ls | jq -r --arg m "$1" '[.spaces[] | select((.machine // "") == $m) | .name] | join(" ")'; }
remote_grouped='acme feature-x private website redesign notes'
# wait_order <machine> <expected> <label>: wait up to 20 s for the expected order.
wait_order() {
  local got='' deadline=$((SECONDS + 20))
  until got="$(order "$1")"; [ "$got" = "$2" ] || [ "$SECONDS" -ge "$deadline" ]; do sleep 0.5; done
  printf '%s (%s): %s\n' "${1:-This computer}" "$3" "$got"
  [ "$got" = "$2" ] || fail "${1:-This computer} ($3): order is '$got', expected '$2'" mods/grouped-spaces/spaces.js
}
# check_status <label>: main-grouped shows and Herdr reports no errors.
check_status() {
  status_json >"$out/status-$1.json" || true
  [ "$(jq -r '.layout // empty' "$out/status-$1.json")" = main-grouped ] || fail "$1: Herdr does not show main-grouped" layouts/main-grouped.json
  jq -e '.errors | type == "array" and length == 0' "$out/status-$1.json" >/dev/null ||
    fail "$1: Herdr reports errors: $(jq -c '.errors' "$out/status-$1.json" 2>/dev/null)" layouts/main-grouped.json
}

group "1. From $from_rev: $from_pins"
start_app from
with_timeout 60 hc machine add "$target" --name "$MACHINE" --json >"$out/machine-add.json" || die "hc machine add $target failed"
deadline=$((SECONDS + 60))
while :; do
  state="$(with_timeout 20 hc machine ls --json 2>/dev/null | jq -r --arg m "$MACHINE" '.machines[]? | select(.name == $m) | .state // empty' || true)"
  [ "$state" = ready ] || [ "$state" = connected ] && break
  [ "$SECONDS" -lt "$deadline" ] || die "machine $MACHINE is '$state', not connected after 60 s"
  sleep 1
done
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=Smoke GIT_AUTHOR_EMAIL=smoke@example.invalid
export GIT_COMMITTER_NAME=Smoke GIT_COMMITTER_EMAIL=smoke@example.invalid
work="$sandbox/work"
git init -q -b main "$work/tool" && git -C "$work/tool" commit -q --allow-empty -m init
mkdir -p "$work/scratch"
new_space() { # <machine or ''> <name> <folder>
  do_cmd space.new "$(jq -cn --arg m "$1" --arg name "$2" --arg folder "$3" '{name: $name, folder: $folder, machine: $m, focus: false}')" |
    jq -er '.space'
}
new_space '' scratch "$work/scratch" >/dev/null
new_space '' tool "$work/tool" >/dev/null
for s in notes:work/notes feature-x:.herdr/worktrees/src/feature-x redesign:work/website-redesign \
  website:work/website private:work/acme/src/private acme:work/acme/src; do
  new_space "$MACHINE" "${s%%:*}" "$RHOME/${s#*:}" >/dev/null || die "space.new ${s%%:*} on $MACHINE failed"
done
mkdir -p "$HOME/.config/herdr-grouped-spaces"
jq -n --arg tool "$work/tool" --arg c "$tools_color" '{schema: 1, groups: [{id: "tools", title: "Tools", color: $c, folders: [$tool]}]}' \
  >"$HOME/.config/herdr-grouped-spaces/groups.json"
jq -n --arg home "$RHOME" --arg acme "$acme_color" --arg website "$website_color" '{schema: 1, groups: [
  {id: "acme", title: "Acme", color: $acme, main: "\($home)/work/acme/src", folders: ["\($home)/work/acme"]},
  {id: "website", title: "Website", color: $website, folders: ["\($home)/work/website", "\($home)/work/website-redesign"]}]}' \
  >"$out/groups-remote.json"
remote <<EOF
cat >.config/herdr-grouped-spaces/groups.json <<'JSON'
$(cat "$out/groups-remote.json")
JSON
EOF
do_cmd layout.switch '{"name":"main-grouped"}' >/dev/null
sleep 3
wait_order "$MACHINE" "$remote_grouped" from
check_status from
shot from
printf 'Group marks: %s\n' "$(marks from)"
endgroup

group 'Fold the Acme group and this computer'
# Acme's header holds its mark; this computer's header is the row above Tools' header (28 px rows).
read -r acme_x acme_y tools_y < <(marks from | jq -r --arg a "$acme_color" --arg t "$tools_color" '"\(.[$a][0]) \(.[$a][1] + 3) \(.[$t][1] + 3)"')
click "$acme_x" "$acme_y"
click "$acme_x" "$((tools_y - 28))"
shot folded
# folds <label>: this computer folded (no Tools header) and Acme folded (Website's header in the
# row under Acme's, not 4 rows down).
folds() {
  marks "$1" | jq -e --arg a "$acme_color" --arg w "$website_color" --arg t "$tools_color" \
    '.[$t] == null and .[$a] != null and .[$w] != null and .[$w][1] - .[$a][1] < 56' >/dev/null
}
printf 'Group marks (folded): %s\n' "$(marks folded)"
folds folded || die 'the clicks did not fold this computer and the Acme group'
stop_app
cp -- "$HERDR_APP_HOME/data/grouped-spaces/store.json" "$out/store-from.json"
endgroup

group "2. To: $to_pins, with the mod from $from_rev"
PATH="$sandbox/bin:$new_bin:$(system_path)"
start_app old-mod
sleep 5 # mods report errors shortly after the first frame; the remote machine reconnects
if [ -z "$same_pins" ]; then
  # A new release opens its "What's new" once; closed as a person would, so the window shows.
  xdotool key Escape && sleep 1
  status_json >"$out/status-old-mod.json" || true
  shot old-mod
  printf 'Recorded, not judged: layout %s, errors %s\n' "$(jq -r '.layout' "$out/status-old-mod.json")" "$(jq -c '.errors' "$out/status-old-mod.json")"
fi
endgroup

group "3. This checkout's install.sh"
# Errors before this point belong to the old mod on the new app: recorded above, not judged.
log_from=$(($(wc -l <"$out/herdr-app-old-mod.log") + 1))
"$ROOT/install.sh" >"$out/install-to.log" 2>&1 || { cat "$out/install-to.log" >&2; die 'install.sh failed'; }
cat "$out/install-to.log"
sleep 5
wait_order "$MACHINE" "$remote_grouped" to
check_status to
shot to
printf 'Group marks (to): %s\n' "$(marks to)"
marks to | jq -e --arg a "$acme_color" --arg w "$website_color" '.[$a] != null and .[$w] != null' >/dev/null ||
  fail "the remote machine's group headers are not drawn: $(marks to)" mods/grouped-spaces/spaces.js
folds to || fail "the folds did not survive the update: $(marks to)" mods/grouped-spaces/spaces.js
endgroup

# log_errors <log> <from line>: Herdr's errors in that log from that line on.
log_errors() {
  tail -n "+$2" "$1" | sed $'s/\x1b\\[[0-9;]*m//g' | grep ' ERROR ' | grep -vF 'Found no xinput mouse pointers' | sort -u -k3 | head -n 20 || true
}
errors="$(log_errors "$out/herdr-app-old-mod.log" "$log_from")"
[ -z "$errors" ] || fail "Errors in the Herdr log after install.sh: $(printf '%s' "$errors" | tr '\n' ' ')"

group '4. The update button'
app_version="$(herdr-app --version | awk '{print $NF}')"
stop_app
# Built for another release, as a mod is after Herdr updates itself; the mod's store holds the folds.
stale_for_update "$ROOT" "$sandbox/release" "$app_version"
start_app button
sleep 5 # the remote machine reconnects; the mod looks for the release
shot button
# The button sits left of the Spaces heading's + (x 238, y 61 in a 1280x800 window).
click 150 61
deadline=$((SECONDS + 60))
until updated_to "$app_version" || [ "$SECONDS" -ge "$deadline" ]; do sleep 1; done
sleep 5 # the hot reload
for file in $(not_updated "$sandbox/release" "$app_version"); do
  fail "the button did not install $file" mods/grouped-spaces/update.js
done
wait_order "$MACHINE" "$remote_grouped" updated
check_status updated
shot updated
printf 'Group marks (updated): %s\n' "$(marks updated)"
folds updated || fail "the folds did not survive the button update: $(marks updated)" mods/grouped-spaces/update.js
errors="$(log_errors "$out/herdr-app-button.log" 1)"
[ -z "$errors" ] || fail "Errors in the Herdr log after the button update: $(printf '%s' "$errors" | tr '\n' ' ')"
endgroup

[ "$failures" -eq 0 ] || die "$failures problem(s) found; screenshots and logs in $out"
printf 'Updated from %s (%s) to %s; screenshots in %s\n' "$from_rev" "$from_pins" "$to_pins" "$out"
