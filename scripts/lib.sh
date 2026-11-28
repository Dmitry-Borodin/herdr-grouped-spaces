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

# The Herdr release target of this machine, as the release manifests name it, or nothing.
herdr_target() {
  case "$(uname -s) $(uname -m)" in
    'Linux x86_64') echo linux-x86_64 ;;
    'Linux aarch64') echo linux-aarch64 ;;
    'Darwin arm64') echo macos-aarch64 ;;
    MINGW*' x86_64' | MSYS*' x86_64' | CYGWIN*' x86_64') echo windows-x86_64 ;;
  esac
}

# A path as the programs under test take it: Windows form under Git Bash, unchanged elsewhere.
native_path() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else printf '%s\n' "$1"; fi; }

# with_timeout <seconds> <command> ...: run it, killed after the given time. macOS has no
# timeout(1), so Perl's alarm stands in there (exit 142 instead of 124).
with_timeout() {
  if command -v timeout >/dev/null; then
    timeout "$@"
  else
    perl -e 'alarm shift; exec @ARGV or die "exec: $!\n"' "$@"
  fi
}

# sha256_of <file>: its SHA-256 in hex.
sha256_of() {
  if command -v sha256sum >/dev/null; then sha256sum -- "$1" | cut -d' ' -f1; else shasum -a 256 -- "$1" | cut -d' ' -f1; fi
}

# System tools only, for a PATH narrowed to the binaries under test: /usr/bin:/bin, plus Windows'
# own System32 under Git Bash.
system_path() {
  local path=/usr/bin:/bin
  if [ -n "${SYSTEMROOT:-}" ] && command -v cygpath >/dev/null; then path="$path:$(cygpath -u "$SYSTEMROOT")/System32"; fi
  printf '%s\n' "$path"
}

# sandbox_env <dir>: point HOME, Herdr's home and every per-user folder Herdr may use into dir, so
# nothing touches the developer's own setup. On Windows also the profile and AppData folders.
sandbox_env() {
  export HOME="$1" HERDR_APP_HOME="$1/herdr-app" XDG_RUNTIME_DIR="$1/run"
  export XDG_CONFIG_HOME="$1/.config" XDG_DATA_HOME="$1/.local/share"
  export XDG_STATE_HOME="$1/.local/state" XDG_CACHE_HOME="$1/.cache"
  if command -v cygpath >/dev/null; then
    USERPROFILE="$(cygpath -w "$1")" APPDATA="$(cygpath -w "$1/AppData/Roaming")" LOCALAPPDATA="$(cygpath -w "$1/AppData/Local")"
    export USERPROFILE APPDATA LOCALAPPDATA
    mkdir -p "$1/AppData/Roaming" "$1/AppData/Local"
  fi
}
