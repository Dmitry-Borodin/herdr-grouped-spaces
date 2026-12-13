#!/usr/bin/env bash
# Download Herdr Desktop (herdr-app) and herdr-core for this machine (Linux x86_64, macOS on Apple
# silicon or Windows x86_64 under Git Bash) from the official release manifests, verify their
# SHA-256 and unpack them into a private directory. Nothing is installed system-wide and no root
# is needed.
#
#   herdr-install.sh resolve pinned|latest        print the release as key=value lines
#   herdr-install.sh install pinned|latest DIR    download (reused from DIR/downloads), verify,
#                                                 unpack; print the directory holding both binaries
#   herdr-install.sh pin                          print .herdr-version lines for the latest release
#
# "pinned" trusts only the versions and SHA-256 values committed in .herdr-version and reads no
# manifest. "latest" takes the version from latest.json and the hash from that version's manifest.
# HERDR_TARGET overrides the target for resolve and pin (e.g. to print another OS's hashes).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASES="https://releases.herdr.dev"
# The targets .herdr-version pins: the first in its third column, the others as <target>=<sha256>.
PIN_TARGETS='linux-x86_64 macos-aarch64 windows-x86_64'

# shellcheck source=scripts/lib.sh
. "$ROOT/scripts/lib.sh"

command -v jq >/dev/null || die 'requires jq'
TARGET="${HERDR_TARGET:-$(herdr_target)}"
case " $PIN_TARGETS " in
  *" $TARGET "*) ;;
  *) die "unsupported platform '$(uname -sm)'; Herdr is pinned for: $PIN_TARGETS" ;;
esac
EXE=''
[ "$TARGET" != windows-x86_64 ] || EXE=.exe

# archive <component>: the release file name for TARGET.
archive() {
  if [ "$1" = core ] && [ "$TARGET" = windows-x86_64 ]; then echo "herdr-core-$TARGET.zip"; else echo "herdr-$1-$TARGET.tar.gz"; fi
}

fetch() {
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
    --retry 5 --retry-all-errors --connect-timeout 20 --max-time 300 "$@"
}

# manifest_field <component> <version|latest> <jq filter>
manifest_field() {
  local path
  if [ "$2" = latest ]; then path="$1/latest.json"; else path="$1/$2/manifest.json"; fi
  fetch "$RELEASES/$path" | jq -er "$3" || die "cannot read $3 from $RELEASES/$path"
}

pinned_field() { # <component> <column>
  awk -v c="$1" -v f="$2" '!/^#/ && $1 == c { print $f; found = 1 } END { exit !found }' \
    "$ROOT/.herdr-version" || die "no '$1' line in .herdr-version"
}

pinned_sha() { # <component>: its SHA-256 for TARGET
  [ "$TARGET" != linux-x86_64 ] || { pinned_field "$1" 3; return; }
  awk -v c="$1" -v t="$TARGET=" '!/^#/ && $1 == c { for (i = 4; i <= NF; i++) if (index($i, t) == 1) { print substr($i, length(t) + 1); found = 1 } }
    END { exit !found }' "$ROOT/.herdr-version" || die "no $TARGET=<sha256> for '$1' in .herdr-version"
}

resolve() {
  local channel="$1" component version sha
  for component in app core; do
    case "$channel" in
      pinned)
        version="$(pinned_field "$component" 2)"
        sha="$(pinned_sha "$component")"
        ;;
      latest)
        version="$(manifest_field "$component" latest .version)"
        sha="$(manifest_field "$component" "$version" ".targets[\"$TARGET\"].sha256")"
        ;;
      *) die "unknown channel: $channel (expected pinned or latest)" ;;
    esac
    [[ "$version" =~ ^[0-9]+(\.[0-9]+)*$ ]] || die "$component: unexpected version '$version'"
    [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die "$component: unexpected SHA-256 '$sha'"
    printf '%s_version=%s\n%s_sha256=%s\n' "$component" "$version" "$component" "$sha"
  done
}

download() { # <component> <version> <sha256> <downloads dir>
  local name file tmp
  name="$(archive "$1")"
  file="$4/$2-$name"
  if [ -f "$file" ] && [ "$(sha256_of "$file")" != "$3" ]; then
    printf 'herdr-install: cached %s does not match its SHA-256; downloading again\n' "$file" >&2
    rm -f -- "$file"
  fi
  if [ ! -f "$file" ]; then
    tmp="$(mktemp "$4/.download.XXXXXX")"
    fetch "$RELEASES/$1/$2/$name" --output "$tmp"
    [ "$(sha256_of "$tmp")" = "$3" ] || { rm -f -- "$tmp"; die "$1 $2 $TARGET: SHA-256 mismatch"; }
    mv -- "$tmp" "$file"
  fi
  printf '%s\n' "$file"
}

check_core_min() { # <app version> <core version>
  local core_min
  core_min="$(manifest_field app "$1" '.core_min // "0"')"
  [ "$(printf '%s\n%s\n' "$core_min" "$2" | sort -V | head -n1)" = "$core_min" ] ||
    die "app $1 needs core >= $core_min, got $2"
}

install() {
  local channel="$1" dir="$2" release app_version core_version bin archive
  release="$(resolve "$channel")"
  app_version="$(sed -n 's/^app_version=//p' <<<"$release")"
  core_version="$(sed -n 's/^core_version=//p' <<<"$release")"
  if [ "$channel" = latest ]; then check_core_min "$app_version" "$core_version"; fi
  mkdir -p "$dir/downloads"
  bin="$dir/app-$app_version-core-$core_version"
  if [ ! -x "$bin/herdr-app$EXE" ] || [ ! -x "$bin/herdr-core$EXE" ]; then
    rm -rf -- "$bin.partial"
    mkdir -p "$bin.partial"
    archive="$(download app "$app_version" "$(sed -n 's/^app_sha256=//p' <<<"$release")" "$dir/downloads")"
    case "$TARGET" in
      # The app bundle stays whole (its code signature covers it); herdr-app runs its binary.
      macos-*) tar -xzf "$archive" -C "$bin.partial" Herdr.app && ln -s Herdr.app/Contents/MacOS/Herdr "$bin.partial/herdr-app" ;;
      *) tar -xzf "$archive" -C "$bin.partial" --strip-components=1 "herdr-app/herdr-app$EXE" ;;
    esac
    archive="$(download core "$core_version" "$(sed -n 's/^core_sha256=//p' <<<"$release")" "$dir/downloads")"
    case "$TARGET" in
      # herdr-core.exe with the ConPTY it runs terminals through; no hc link on Windows.
      # Windows' own tar.exe (bsdtar) reads zip; runner images may lack unzip.
      windows-*) "${SYSTEMROOT:-C:/Windows}/System32/tar.exe" -xf "$(cygpath -w "$archive")" -C "$(cygpath -w "$bin.partial")" herdr-core.exe conpty ;;
      *) tar -xzf "$archive" -C "$bin.partial" herdr-core && ln -s herdr-core "$bin.partial/hc" ;;
    esac
    rm -rf -- "$bin"
    mv -- "$bin.partial" "$bin"
  fi
  [ "$("$bin/herdr-app$EXE" --version | tr -d '\r')" = "herdr-app $app_version" ] || die 'unexpected herdr-app version'
  printf '%s\n' "$bin"
}

case "${1:-}" in
  resolve) [ $# -eq 2 ] || die 'usage: resolve pinned|latest'; resolve "$2" ;;
  install) [ $# -eq 3 ] || die 'usage: install pinned|latest DIR'; install "$2" "$3" ;;
  pin)
    TARGET=linux-x86_64
    release="$(resolve latest)"
    check_core_min "$(sed -n 's/^app_version=//p' <<<"$release")" "$(sed -n 's/^core_version=//p' <<<"$release")"
    for component in app core; do
      version="$(sed -n "s/^${component}_version=//p" <<<"$release")"
      line="$component $version $(sed -n "s/^${component}_sha256=//p" <<<"$release")"
      for target in $PIN_TARGETS; do
        [ "$target" != linux-x86_64 ] || continue
        sha="$(manifest_field "$component" "$version" ".targets[\"$target\"].sha256")"
        [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die "$component $target: unexpected SHA-256 '$sha'"
        line="$line $target=$sha"
      done
      printf '%s\n' "$line"
    done
    ;;
  *) die 'usage: herdr-install.sh resolve|install|pin ...' ;;
esac
