#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Install or update Grouped Spaces from this checkout into Herdr's home: copies
# mods/grouped-spaces/ and layouts/main-grouped.json (never symlinks), runs `herdr-app check` and
# switches the open window to main-grouped. Refuses to replace a grouped-spaces mod or a
# main-grouped layout that did not come from this repository.
#
#   ./install.sh [--no-switch]
#
# Herdr's home: $HERDR_APP_HOME, else ${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app.
# Back to the shipped sidebar: herdr-app do layout.switch '{"name":"main"}'
set -euo pipefail
src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
h="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}"
switch=1
case "${1:-}" in
  '') ;;
  --no-switch) switch=0 ;;
  *) printf 'usage: %s [--no-switch]\n' "$0" >&2; exit 2 ;;
esac
die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

mod="$h/mods/grouped-spaces"
layout="$h/layouts/main-grouped.json"
MARK='Modified by the herdr-grouped-spaces authors'

if [ ! -f "$src/mods/grouped-spaces/main.js" ] || [ ! -f "$src/layouts/main-grouped.json" ]; then
  die "run it from a checkout of herdr-grouped-spaces ($src has no mod)"
fi
[ -d "$h" ] || die "no Herdr home at $h; start Herdr once, or set HERDR_APP_HOME"

# Ours: the mod's main.js carries this repository's header; the layout shows our mod in its
# spaces block. Anything else under those names belongs to someone else.
refusals=()
if [ -e "$mod" ] || [ -L "$mod" ]; then
  if [ -L "$mod" ] || [ ! -f "$mod/main.js" ] || ! grep -qF "$MARK" "$mod/main.js"; then
    refusals+=("$mod exists and is not Grouped Spaces from this repository")
  fi
fi
if [ -e "$layout" ] || [ -L "$layout" ]; then
  if [ -L "$layout" ] || ! grep -qE '"mod": *"grouped-spaces"' "$layout"; then
    refusals+=("$layout exists and is not this repository's layout")
  fi
fi
if [ ${#refusals[@]} -gt 0 ]; then
  printf 'install.sh: %s\n' "${refusals[@]}" >&2
  die 'nothing changed; move those aside or install by hand under other names'
fi

mkdir -p "$h/mods" "$h/layouts"
# Copy next to the target, then swap, so Herdr never loads a half-copied folder.
staging="$(mktemp -d "$h/mods/.grouped-spaces.XXXXXX")"
trap 'rm -rf -- "$staging"' EXIT
cp -R -- "$src/mods/grouped-spaces/." "$staging/"
if [ -d "$mod" ]; then
  old="$(mktemp -d "$h/mods/.grouped-spaces-old.XXXXXX")"
  mv -- "$mod" "$old/grouped-spaces"
  mv -- "$staging" "$mod"
  rm -rf -- "$old"
else
  mv -- "$staging" "$mod"
fi
cp -- "$src/layouts/main-grouped.json" "$layout.tmp"
mv -- "$layout.tmp" "$layout"
printf 'Installed %s and %s\n' "$mod" "$layout"

if command -v herdr-app >/dev/null; then
  herdr-app check "$mod"
  if [ "$switch" -eq 1 ]; then
    herdr-app 'do' layout.switch '{"name":"main-grouped"}' >/dev/null ||
      printf 'Herdr is not open; pick "main-grouped" in Settings or with ctrl-shift-l later.\n'
  fi
else
  printf 'herdr-app is not on PATH: run "herdr-app check %s", then switch to main-grouped.\n' "$mod"
fi
printf 'Groups file: ~/.config/herdr-grouped-spaces/groups.json (see docs/groups-file.md)\n'
