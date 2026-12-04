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
  # herdr-core's own variables (HC_SOCKET, HC_SESSION, HC_SSH, ...) would point at another core
  # or change how it reaches machines.
  local name
  for name in $(compgen -e); do case "$name" in HC_*) unset "$name" ;; esac; done
  export HOME="$1" HERDR_APP_HOME="$1/herdr-app" XDG_RUNTIME_DIR="$1/run"
  export XDG_CONFIG_HOME="$1/.config" XDG_DATA_HOME="$1/.local/share"
  export XDG_STATE_HOME="$1/.local/state" XDG_CACHE_HOME="$1/.cache"
  if command -v cygpath >/dev/null; then
    USERPROFILE="$(cygpath -w "$1")" APPDATA="$(cygpath -w "$1/AppData/Roaming")" LOCALAPPDATA="$(cygpath -w "$1/AppData/Local")"
    export USERPROFILE APPDATA LOCALAPPDATA
    mkdir -p "$1/AppData/Roaming" "$1/AppData/Local"
  fi
}

# private_dir <dir>: create it readable only by this user. NTFS under Git Bash has no such mode.
private_dir() { if command -v cygpath >/dev/null; then mkdir -p -- "$1"; else mkdir -m 700 -- "$1"; fi; }

# sandbox_cores <dir>: PIDs of herdr-core processes whose HOME is dir (Linux /proc), else of every
# herdr-core process where that cannot be told; nothing where pgrep is missing (Git Bash).
sandbox_cores() {
  local pid pids=()
  for pid in $(pgrep -x herdr-core 2>/dev/null; pgrep -x hc 2>/dev/null); do
    if [ -r "/proc/$pid/environ" ]; then
      tr '\0' '\n' <"/proc/$pid/environ" 2>/dev/null | grep -qxF "HOME=$1" || continue
    fi
    pids+=("$pid")
  done
  [ ${#pids[@]} -eq 0 ] || printf '%s\n' "${pids[*]}"
}

# remove_sandbox <dir>: remove it once the core it ran has let go: `herdr-core server stop` can
# return while the server still writes its state there. Warns instead of failing after 15 s, with
# the PIDs of the cores still running.
remove_sandbox() {
  local deadline=$((SECONDS + 15))
  until rm -rf -- "$1" 2>/dev/null; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      annotate warning '' "could not remove the sandbox $1 (herdr-core PID: $(sandbox_cores "$1" || true)): $(rm -rf -- "$1" 2>&1 | head -n 3)"
      return 0
    fi
    sleep 0.5
  done
}

# make_sandbox: a new private directory for a throwaway Herdr home, without symlinks in its path
# (macOS: /var is /private/var), so folders match what Herdr and git report. On macOS under /tmp:
# $TMPDIR there is so long that herdr-core's socket path would pass the 103-byte limit.
make_sandbox() {
  local dir
  if [ "$(uname -s)" = Darwin ]; then dir="$(mktemp -d /tmp/herdr.XXXXXX)"; else dir="$(mktemp -d)"; fi
  (cd "$dir" && pwd -P)
}

# The remote machine of the remote smokes: a throwaway Docker container from Debian with sshd and
# git, pinned by digest, and a non-root user.
BASE_IMAGE='debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0'
RUSER=dev
RHOME="/home/$RUSER"

# start_remote <herdr-core>: build image $tag and start container $container from it: sshd on
# 127.0.0.1:$port, key-only login as $RUSER (target: $target), that herdr-core, and the smokes' Git
# checkouts in the user's home (a main checkout, a nested repo, linked worktrees, a plain folder).
# The client key, config and known_hosts go to $sandbox/ssh, which the caller's ssh wrapper reads.
# Needs sandbox, out and tag set, and $sandbox/ssh created; the caller's cleanup runs stop_remote.
# shellcheck disable=SC2034,SC2154 # sets port and target, reads sandbox, out and tag: the caller's
start_remote() {
  local ctx="$sandbox/image" option deadline
  mkdir "$ctx"
  ssh-keygen -q -t ed25519 -N '' -C e2e-client -f "$sandbox/ssh/id_ed25519"
  ssh-keygen -q -t ed25519 -N '' -C e2e-host -f "$ctx/ssh_host_ed25519_key"
  cp -- "$sandbox/ssh/id_ed25519.pub" "$ctx/authorized_keys"
  # The binary herdr-install.sh verified against .herdr-version, copied, never downloaded again.
  cp -- "$1" "$ctx/herdr-core"
  cat >"$ctx/sshd_config" <<'EOF'
Port 2222
HostKey /etc/ssh/ssh_host_ed25519_key
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
AuthenticationMethods publickey
UsePAM no
AllowUsers dev
EOF
  cat >"$ctx/Dockerfile" <<EOF
FROM $BASE_IMAGE
RUN apt-get -o Acquire::Retries=3 update -qq \\
 && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y -qq --no-install-recommends openssh-server git >/dev/null \\
 && rm -rf /var/lib/apt/lists/* && mkdir -p /run/sshd && rm -f /etc/ssh/ssh_host_*_key* \\
 && useradd --create-home --shell /bin/bash $RUSER && usermod -p "*" $RUSER
COPY --chmod=600 ssh_host_ed25519_key /etc/ssh/ssh_host_ed25519_key
COPY --chmod=644 sshd_config /etc/ssh/sshd_config
COPY --chown=$RUSER:$RUSER --chmod=600 authorized_keys $RHOME/.ssh/authorized_keys
COPY --chown=$RUSER:$RUSER --chmod=755 herdr-core $RHOME/.local/bin/herdr-core
RUN chmod 700 $RHOME/.ssh && ln -s herdr-core $RHOME/.local/bin/hc
USER $RUSER
RUN printf '%s\\n' "PS1='\\\\w \\\\\$ '" >$RHOME/.bashrc && cp $RHOME/.bashrc $RHOME/.bash_profile
USER root
EXPOSE 2222
CMD ["/usr/sbin/sshd", "-D", "-e"]
EOF
  docker build -q -t "$tag" "$ctx" >/dev/null 2>"$out/docker-build.log" || { cat "$out/docker-build.log" >&2; die 'docker build failed'; }
  # Not --rm: the cleanup saves sshd's log before it removes the container. sshd needs only to
  # switch users and chroot its unprivileged child.
  container="$(docker run -d --publish 127.0.0.1::2222 --security-opt no-new-privileges \
    --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add SYS_CHROOT "$tag")"
  port="$(docker port "$container" 2222/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p' | head -n1)"
  [ -n "$port" ] || die "no published port for the container"
  printf '[127.0.0.1]:%s %s\n' "$port" "$(cut -d' ' -f1-2 "$ctx/ssh_host_ed25519_key.pub")" >"$sandbox/ssh/known_hosts"
  cat >"$sandbox/ssh/config" <<EOF
Host *
  IdentityFile $sandbox/ssh/id_ed25519
  IdentitiesOnly yes
  IdentityAgent none
  UserKnownHostsFile $sandbox/ssh/known_hosts
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking yes
  PasswordAuthentication no
  KbdInteractiveAuthentication no
  LogLevel ERROR
EOF
  target="$RUSER@127.0.0.1:$port"
  deadline=$((SECONDS + 30))
  until with_timeout 10 ssh -o BatchMode=yes -p "$port" "$RUSER@127.0.0.1" true 2>"$out/ssh-probe.log"; do
    [ "$SECONDS" -lt "$deadline" ] || { cat "$out/ssh-probe.log" >&2; die "ssh to the container on port $port failed"; }
    sleep 1
  done
  printf 'Container %s answers ssh on 127.0.0.1:%s as %s, key only\n' "${container:0:12}" "$port" "$RUSER"
  # Key only: sshd itself must refuse passwords and keyboard logins.
  docker exec "$container" /usr/sbin/sshd -T >"$sandbox/sshd-T" 2>&1 || die "sshd -T failed: $(cat "$sandbox/sshd-T")"
  for option in 'passwordauthentication no' 'kbdinteractiveauthentication no' 'permitrootlogin no' 'authenticationmethods publickey'; do
    grep -qx "$option" "$sandbox/sshd-T" || die "the container's sshd does not have '$option'"
  done
  remote <<'EOF'
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=Smoke GIT_AUTHOR_EMAIL=smoke@example.invalid
export GIT_COMMITTER_NAME=Smoke GIT_COMMITTER_EMAIL=smoke@example.invalid
make_repo() { mkdir -p "$1" && git -C "$1" init -q -b main && git -C "$1" commit -q --allow-empty -m init; }
make_repo work/acme/src
make_repo work/acme/src/private
git -C work/acme/src worktree add -q -b feature-x "$HOME/.herdr/worktrees/src/feature-x"
make_repo work/website
git -C work/website worktree add -q -b redesign "$HOME/work/website-redesign"
mkdir -p work/notes .config/herdr-grouped-spaces
EOF
}

# remote: run a shell script from stdin as the remote user, in its home.
remote() { docker exec -i -u "$RUSER" -w "$RHOME" -e HOME="$RHOME" "$container" bash -euo pipefail -s; }

# stop_remote: save sshd's log to $out, remove the container and its image.
stop_remote() {
  if [ -n "$container" ]; then
    docker logs "$container" >"$out/sshd.log" 2>&1 || true
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
  docker image rm -f "$tag" >/dev/null 2>&1 || true
}

# The update button of Grouped Spaces, without GitHub (herdr-upgrade-smoke.sh, herdr-smoke.sh).
# stale_for_update <checkout> <releases dir> <app version>, with Herdr stopped: that checkout's mod
# and layout as the release for that app under <releases dir>/herdr-<version>/; the copy installed
# in $HERDR_APP_HOME marked as built for another release, every file of it changed (so a compare
# shows each was rewritten), and the mod's test-only release URL pointed at <releases dir>.
stale_for_update() {
  local root="$1" releases="$2" file url
  local mod="$HERDR_APP_HOME/mods/grouped-spaces" release="$2/herdr-$3"
  local store="$HERDR_APP_HOME/data/grouped-spaces/store.json"
  mkdir -p "$release/mods/grouped-spaces" "$release/layouts" "${store%/*}"
  while IFS= read -r file; do
    cp -- "$root/mods/grouped-spaces/$file" "$release/mods/grouped-spaces/"
  done < <(jq -r '.[]' "$root/mods/grouped-spaces/files.json" | tr -d '\r') # jq ends lines with CRLF on Windows
  cp -- "$root/layouts/main-grouped.json" "$release/layouts/"
  sed 's/^export const BUILT_FOR = ".*";$/export const BUILT_FOR = "0.0.1";/' "$mod/grouping.js" >"$releases/grouping.js.tmp"
  mv -- "$releases/grouping.js.tmp" "$mod/grouping.js"
  for file in "$mod"/*.js; do printf '// before the update\n' >>"$file"; done
  for file in "$mod"/*.json "$HERDR_APP_HOME/layouts/main-grouped.json"; do printf '\n' >>"$file"; done
  # A file URL curl takes on every system: file:///tmp/… or file:///C:/….
  url="file:///$(native_path "$releases" | sed -e 's|\\|/|g' -e 's|^/*||')"
  [ -f "$store" ] || printf '{}\n' >"$store"
  jq --arg url "$url" '. + {"update.releases": $url}' "$store" >"$releases/store.json.tmp"
  mv -- "$releases/store.json.tmp" "$store"
}

# updated_to <app version>: whether the installed mod is built for that app.
updated_to() { grep -qxF "export const BUILT_FOR = \"$1\";" "$HERDR_APP_HOME/mods/grouped-spaces/grouping.js"; }

# not_updated <releases dir> <app version>: the release's files the installed copy differs from.
not_updated() {
  local release="$1/herdr-$2" file installed
  for file in "$release"/mods/grouped-spaces/* "$release/layouts/main-grouped.json"; do
    case "$file" in
      */layouts/*) installed="$HERDR_APP_HOME/layouts/${file##*/}" ;;
      *) installed="$HERDR_APP_HOME/mods/grouped-spaces/${file##*/}" ;;
    esac
    cmp -s "$file" "$installed" || printf '%s\n' "${file#"$release/"}"
  done
}
