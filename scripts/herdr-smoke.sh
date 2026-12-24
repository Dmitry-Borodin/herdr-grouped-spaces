#!/usr/bin/env bash
# Open the real Herdr window with a throwaway home holding this repository's mods/ and layouts/,
# switch to each repository layout and fail if Herdr reports errors from files or mods. Saves a
# screenshot per layout. Needs herdr-app, herdr-core, git, jq and Node.js; on Linux also Xvfb and a
# software Vulkan driver (Mesa lavapipe), which give it a virtual display. On macOS and Windows the
# window opens on the session's own desktop.
#
# Grouped Spaces: before the layouts are shown, spaces open on real Git checkouts in the sandbox
# (a main checkout, a nested repo, linked worktrees, a plain folder), so main-grouped first shows
# the flat fallback (no groups file). Then a groups file is written and main-grouped shown again:
# the flat order must be the shipped sidebar's, the grouped one the expected order, and the group
# headers' dot colors must show in the grouped screenshot only, and again once the sidebar is
# resized to the narrow rail. preview.png is cut from the grouped window before that.
# On Windows the groups file names the same folders in their Windows form.
#
#   herdr-smoke.sh BIN_DIR [OUT_DIR]   BIN_DIR from herdr-install.sh; OUT_DIR gets screenshots
#                                      and logs (default: .build/herdr-smoke)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib.sh
. "$ROOT/scripts/lib.sh"
bin="$(cd "${1:?usage: herdr-smoke.sh BIN_DIR [OUT_DIR]}" && pwd)"
out="${2:-$ROOT/.build/herdr-smoke}"
os="$(uname -s)"
exe=''
case "$os" in MINGW* | MSYS* | CYGWIN*) os=Windows exe=.exe ;; esac
app="$bin/herdr-app$exe"
if [ ! -x "$app" ] || [ ! -x "$bin/herdr-core$exe" ]; then die "herdr-app and herdr-core expected in $bin"; fi
if [ "$os" = Linux ]; then command -v Xvfb >/dev/null || die 'requires Xvfb'; fi
# Resolved now: PATH is narrowed to the binaries under test below.
jq_bin="$(command -v jq)" || die 'requires jq'
git_bin="$(command -v git)" || die 'requires git'
node="$(command -v node)" || die 'requires node'
jq() { "$jq_bin" "$@"; }
git() { "$git_bin" "$@"; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"

sandbox="$(make_sandbox)"
xvfb_pid='' app_pid=''
sandbox_env "$sandbox"
# Only the binaries under test, git (which the shipped sidebar runs) and system tools: the app
# must not fall back to another installed herdr-core. git comes as a link in the sandbox, not with
# its whole folder (on macOS often /opt/homebrew/bin). On Windows git.exe needs the DLLs beside
# it and Git Bash's ln copies rather than links, so there its folder is added.
PATH="$bin:$(system_path)"
case ":$PATH:" in
  *":${git_bin%/*}:"*) ;;
  *)
    if [ "$os" = Windows ]; then
      PATH="$PATH:${git_bin%/*}"
    else
      mkdir "$sandbox/bin" && ln -s "$git_bin" "$sandbox/bin/git"
      PATH="$PATH:$sandbox/bin"
    fi
    ;;
esac
export PATH
unset WAYLAND_DISPLAY
# Set only after the sandbox environment is exported, so the stop below can only reach the core
# this run started inside the sandbox, never the developer's own.
cleanup() {
  with_timeout 20 "$bin/herdr-core$exe" server stop >/dev/null 2>&1 || true
  [ -z "$app_pid" ] || kill "$app_pid" 2>/dev/null || true
  [ -z "$xvfb_pid" ] || kill "$xvfb_pid" 2>/dev/null || true
  wait 2>/dev/null || true
  remove_sandbox "$sandbox"
}
trap cleanup EXIT
private_dir "$sandbox/run"

# Personal mods and layouts go in before the first start, as a person would install them: with
# install.sh, which must first refuse a main-grouped layout from elsewhere and change nothing.
shopt -s nullglob
mkdir -p "$HERDR_APP_HOME/mods" "$HERDR_APP_HOME/layouts"
mods=("$ROOT"/mods/*/)
layouts=("$ROOT"/layouts/*.json)
printf '{}\n' >"$HERDR_APP_HOME/layouts/main-grouped.json"
if "$ROOT/install.sh" --no-switch >"$out/install-refused.log" 2>&1; then
  cat "$out/install-refused.log" >&2
  die 'install.sh replaced a main-grouped layout from elsewhere'
fi
[ ! -e "$HERDR_APP_HOME/mods/grouped-spaces" ] || die 'install.sh refused but still installed the mod'
rm -- "$HERDR_APP_HOME/layouts/main-grouped.json"
"$ROOT/install.sh" --no-switch >"$out/install.log" 2>&1 || { cat "$out/install.log" >&2; die 'install.sh failed'; }
cmp -s "$ROOT/layouts/main-grouped.json" "$HERDR_APP_HOME/layouts/main-grouped.json" || die 'install.sh did not install the layout'
# A neutral shell prompt for the screenshots and preview.png: no user or host name of the machine
# that runs this. Bash reads ~/.bashrc after the system file, and ~/.bash_profile as a login shell.
# Not on Windows, where terminals run PowerShell and /bin/bash is no Windows path.
if [ "$os" != Windows ]; then
  for rc in .bashrc .bash_profile; do printf '%s\n' "PS1='\\w \\\$ '" >"$HOME/$rc"; done
  export SHELL=/bin/bash
fi
# The first-run welcome would cover the window in every screenshot; mark it as skipped.
printf '{"frame.welcomed":"skipped"}\n' >"$HERDR_APP_HOME/shared.json"
if [ ${#mods[@]} -eq 0 ] && [ ${#layouts[@]} -eq 0 ]; then
  annotate notice '' 'No mods/ or layouts/ yet; only checking that the shipped Herdr window opens.'
fi

if [ "$os" = Linux ]; then
  Xvfb -displayfd 9 -screen 0 1280x800x24 -nolisten tcp 9>"$sandbox/display" >"$out/xvfb.log" 2>&1 &
  xvfb_pid=$!
  for _ in $(seq 50); do [ -s "$sandbox/display" ] && break; sleep 0.1; done
  [ -s "$sandbox/display" ] || die "Xvfb did not start (see $out/xvfb.log)"
  DISPLAY=":$(tr -d '[:space:]' <"$sandbox/display")"
  export DISPLAY
fi

"$app" >"$out/herdr-app.log" 2>&1 &
app_pid=$!

# Every call to the running window is bounded, and every wait has a deadline, so a hung app or a
# missing core fails within about a minute with the diagnostics below.
# status_json [deadline]: one status call, cut short at the deadline (in $SECONDS) if one is given.
status_json() {
  local limit=20
  if [ -n "${1:-}" ] && [ $(($1 - SECONDS)) -lt "$limit" ]; then limit=$(($1 - SECONDS)); fi
  [ "$limit" -gt 0 ] || return 1
  with_timeout "$limit" "$app" status 2>>"$out/status.log"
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
# verify <layout name> [shot label]: wait until it shows, let mods settle, then require no
# reported errors.
verify() {
  local name="$1" label="${2:-$1}" shown='' deadline=$((SECONDS + 30))
  group "layout $name ($label)"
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
  cp -- "$sandbox/status.json" "$out/status-$label.json"
  cat "$sandbox/status.json"
  with_timeout 20 "$app" shot "$(native_path "$out/shot-$label.png")" >/dev/null || annotate warning '' "no screenshot for layout $name"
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

# do_cmd <command> <json args>: run a window command, print its answer.
do_cmd() { with_timeout 20 "$app" 'do' "$1" "$2"; }
space_order() { with_timeout 20 "$app" ls | jq -r '[.spaces[].name] | join(" ")'; }

# Real checkouts for Grouped Spaces: what the shipped sidebar nests and what the groups file names.
work="$sandbox/work"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=Smoke GIT_AUTHOR_EMAIL=smoke@example.invalid
export GIT_COMMITTER_NAME=Smoke GIT_COMMITTER_EMAIL=smoke@example.invalid
make_repo() { mkdir -p "$1" && git -C "$1" init -q -b main && git -C "$1" commit -q --allow-empty -m init; }
grouped_mod="$ROOT/mods/grouped-spaces"
if [ -d "$grouped_mod" ]; then
  make_repo "$work/acme/src"
  make_repo "$work/acme/src/private" # a nested repo inside the main checkout
  git -C "$work/acme/src" worktree add -q -b feature-x "$HOME/.herdr/worktrees/src/feature-x"
  make_repo "$work/website"
  git -C "$work/website" worktree add -q -b redesign "$work/website-redesign"
  mkdir -p "$work/notes"
  # Created out of order, so both the shipped nesting and the groups have something to do.
  new_space() { # <name> <folder>
    do_cmd space.new "$(jq -cn --arg name "$1" --arg folder "$(native_path "$2")" '{name: $name, folder: $folder, focus: false}')" |
      jq -r '.space'
  }
  new_space notes "$work/notes" >/dev/null
  new_space feature-x "$HOME/.herdr/worktrees/src/feature-x" >/dev/null
  new_space redesign "$work/website-redesign" >/dev/null
  new_space website "$work/website" >/dev/null
  new_space acme/private "$work/acme/src/private" >/dev/null
  acme="$(new_space acme "$work/acme/src")"
  do_cmd space.select "$(jq -cn --arg id "$acme" '{id: $id}')" >/dev/null
  # Let the shipped main sidebar finish its git checks and space.moves before switching layouts.
  # Each checkout above has one worktree, so nesting puts these pairs next to each other.
  deadline=$((SECONDS + 60))
  while :; do
    nested="$(space_order)"
    [[ " $nested " == *" acme feature-x "* && " $nested " == *" website redesign "* ]] && break
    [ "$SECONDS" -lt "$deadline" ] || die "main sidebar did not nest worktrees within 60 s: '$nested' (expected acme feature-x and website redesign adjacent)"
    sleep 0.5
  done
fi

verify main
for file in "${layouts[@]}"; do
  name="$(basename -- "$file" .json)"
  result="$(with_timeout 20 "$app" 'do' layout.switch "$(jq -cn --arg name "$name" '{name: $name}')" 2>&1)" || {
    annotate error "layouts/$name.json" "layout.switch $name failed: $result"
    failures=$((failures + 1))
    continue
  }
  verify "$name"
done

# Group dot colors that nothing else in the window uses, so finding them proves headers are drawn.
acme_color='#3b6fd8' website_color='#2f9e6e'
# header_pixels <png>: how many pixels of each group color the sidebar's spaces list shows.
header_pixels() { "$node" "$ROOT/scripts/png-tool.mjs" count "$1" 0 70 268 310 "$acme_color" "$website_color"; }

if [ -d "$grouped_mod" ]; then
  group 'Grouped Spaces without a groups file'
  flat="$(space_order)"
  printf 'Order without a groups file: %s\n' "$flat"
  # What Herdr's own sidebar does with these spaces: worktrees under their checkout, else as made.
  shipped='notes website redesign acme/private acme feature-x'
  if [ "$flat" != "$shipped" ]; then
    annotate error "$grouped_mod/spaces.js" "without a groups file the order is '$flat', not the shipped sidebar's '$shipped'"
    failures=$((failures + 1))
  fi
  endgroup
fi
if [ -d "$grouped_mod" ]; then
  group 'Grouped Spaces with a groups file'
  mkdir -p "$HOME/.config/herdr-grouped-spaces"
  # Paths as Herdr reports them: the Windows form on Windows (native_path).
  jq -n --arg acme_main "$(native_path "$work/acme/src")" --arg acme_dir "$(native_path "$work/acme")" \
    --arg website "$(native_path "$work/website")" --arg redesign "$(native_path "$work/website-redesign")" \
    --arg acme "$acme_color" --arg website_color "$website_color" '{
    schema: 1,
    groups: [
      {id: "acme", title: "Acme", color: $acme, main: $acme_main, folders: [$acme_dir], "x-herdr-smoke": {}},
      {id: "website", title: "Website", color: $website_color, folders: [$website, $redesign], "x-herdr-smoke": {}}
    ]}' >"$HOME/.config/herdr-grouped-spaces/groups.json"
  expected='acme feature-x acme/private website redesign notes'
  cp -- "$HOME/.config/herdr-grouped-spaces/groups.json" "$out/groups.json"
  # A layout switch starts its mods fresh, so the file is read at once.
  do_cmd layout.switch '{"name":"main"}' >/dev/null
  do_cmd layout.switch '{"name":"main-grouped"}' >/dev/null
  endgroup
  verify main-grouped main-grouped-groups
  # The first read and the git checks of six local repos take well under a second, but a loaded
  # runner can be slow: wait up to 15 s after the layout showed. A wrong order fails fast: any
  # order other than the flat one that holds for 3 s, and still a second later, is the mod's answer.
  grouped='' last='' since=$SECONDS deadline=$((SECONDS + 15))
  while :; do
    grouped="$(space_order)"
    [ "$grouped" = "$last" ] || { last="$grouped" since=$SECONDS; }
    if [ "$grouped" = "$expected" ] || [ "$SECONDS" -ge "$deadline" ]; then break; fi
    if [ "$grouped" != "$flat" ] && [ $((SECONDS - since)) -ge 3 ]; then
      # Not a batch caught half-applied: look once more before calling it the mod's answer.
      sleep 1
      grouped="$(space_order)"
      break
    fi
    sleep 0.5
  done
  if [ "$grouped" != "$expected" ]; then
    annotate error "$grouped_mod/spaces.js" "grouped space order is '$grouped', expected '$expected' (flat: '$flat')"
    failures=$((failures + 1))
  else
    printf 'Grouped order: %s\n' "$grouped"
  fi
  with_timeout 20 "$app" shot "$(native_path "$out/shot-main-grouped-groups.png")" >/dev/null
  flat_pixels="$(header_pixels "$out/shot-main-grouped.png")"
  grouped_pixels="$(header_pixels "$out/shot-main-grouped-groups.png")"
  printf 'Group dot pixels: flat %s, grouped %s\n' "$flat_pixels" "$grouped_pixels"
  if ! jq -e 'all(.[]; . == 0)' <<<"$flat_pixels" >/dev/null; then
    annotate error "$grouped_mod/spaces.js" "the flat sidebar shows group colors: $flat_pixels"
    failures=$((failures + 1))
  fi
  # A 9 px mark is about 60 pixels of its exact color; fewer means no header was drawn.
  if ! jq -e 'all(.[]; . >= 20)' <<<"$grouped_pixels" >/dev/null; then
    annotate error "$grouped_mod/spaces.js" "group headers are not drawn (dot pixels: $grouped_pixels)"
    failures=$((failures + 1))
  fi
  # The gallery picture: the sidebar and the start of the terminal, from the real window.
  "$node" "$ROOT/scripts/png-tool.mjs" crop "$out/shot-main-grouped-groups.png" "$out/preview.png" 0 0 720 380
  # The narrow rail: the sidebar resized as its own fold button does. Each group header is then a
  # flat bar in its color, 12x3 px (about 32 pixels), where the open sidebar draws a 9x9 square: the
  # bar's shape tells the rail from a sidebar that stayed open (or a stale frame), and its area from a
  # stray line or scattered pixels.
  if result="$(do_cmd layout.resize '{"id":"sidebar","px":44}' 2>&1)"; then
    sleep 2
    with_timeout 20 "$app" shot "$(native_path "$out/shot-main-grouped-rail.png")" >/dev/null
    rail_marks="$("$node" "$ROOT/scripts/png-tool.mjs" size "$out/shot-main-grouped-rail.png" 0 70 80 310 "$acme_color" "$website_color")"
    rail_pixels="$("$node" "$ROOT/scripts/png-tool.mjs" count "$out/shot-main-grouped-rail.png" 0 70 80 310 "$acme_color" "$website_color")"
    printf 'Group marks on the rail: sizes (width, height) %s, pixels %s\n' "$rail_marks" "$rail_pixels"
    if ! jq -e 'all(.[]; . != null and .[0] >= 8 and .[1] <= 4)' <<<"$rail_marks" >/dev/null ||
      ! jq -e 'all(.[]; . >= 20)' <<<"$rail_pixels" >/dev/null; then
      annotate error "$grouped_mod/spaces.js" "the rail does not show group bars (mark sizes: $rail_marks, pixels: $rail_pixels)"
      failures=$((failures + 1))
    fi
  else
    annotate error '' "layout.resize of the sidebar failed: $result"
    failures=$((failures + 1))
  fi
fi

# The update button's path without a click (macOS and Windows have no xdotool here): the
# installed mod marked as built for another release, this checkout served as the release for the
# running app from a local folder, and the mod's command `grouped-spaces.update`, sent until the
# mod has found the release and installed it.
if [ -d "$grouped_mod" ]; then
  group 'Grouped Spaces: update from a release'
  app_version="$("$app" --version | awk '{print $NF}')"
  kill "$app_pid"
  wait "$app_pid" 2>/dev/null || true
  stale_for_update "$ROOT" "$sandbox/release" "$app_version"
  "$app" >>"$out/herdr-app.log" 2>&1 &
  app_pid=$!
  deadline=$((SECONDS + 60))
  until status_json "$deadline" >"$sandbox/status.json"; do
    kill -0 "$app_pid" 2>/dev/null || die 'herdr-app exited during the restart'
    [ "$SECONDS" -lt "$deadline" ] || die 'herdr-app window did not answer status within 60 s of the restart'
    sleep 1
  done
  do_cmd layout.switch '{"name":"main-grouped"}' >/dev/null
  deadline=$((SECONDS + 90))
  until updated_to "$app_version" || [ "$SECONDS" -ge "$deadline" ]; do
    do_cmd grouped-spaces.update '{}' >/dev/null 2>&1 || true
    sleep 3
  done
  sleep 5 # the hot reload
  missing="$(not_updated "$sandbox/release" "$app_version")"
  endgroup
  if [ -n "$missing" ]; then
    annotate error "$grouped_mod/update.js" "the update did not install: $(printf '%s' "$missing" | tr '\n' ' ')"
    failures=$((failures + 1))
  else
    printf 'Updated from a local release for Herdr %s\n' "$app_version"
  fi
  verify main-grouped main-grouped-updated
fi

for file in "$HERDR_APP_HOME"/*.error "$HERDR_APP_HOME"/layouts/*.error; do
  annotate error '' "Herdr wrote ${file#"$HERDR_APP_HOME"/}: $(head -c 2000 "$file")"
  failures=$((failures + 1))
done

# Errors thrown later from mod timers and async work reach only the log, not status. Any ERROR
# line fails the run unless it is listed here as known harmless on a virtual display.
log_allowlist='Found no xinput mouse pointers'
sed $'s/\x1b\\[[0-9;]*m//g' "$out/herdr-app.log" >"$sandbox/app.log"
log_errors="$(grep ' ERROR ' "$sandbox/app.log" | grep -vF "$log_allowlist" | sort -u -k3 | head -n 20 || true)"
if [ -n "$log_errors" ]; then
  annotate error '' "Errors in the Herdr log: $(printf '%s' "$log_errors" | tr '\n' ' ')"
  failures=$((failures + 1))
fi

[ "$failures" -eq 0 ] || die "$failures problem(s) found; screenshots and logs in $out"
printf 'Herdr window loaded without errors (%d layout(s), %d mod(s)); screenshots in %s\n' \
  "${#layouts[@]}" "${#mods[@]}" "$out"
