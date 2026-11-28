#!/usr/bin/env bash
# Grouped Spaces on a remote machine, end to end: a throwaway Docker container stands in for a
# remote machine (sshd on 127.0.0.1, a non-root user, key-only login, the pinned herdr-core from
# BIN_DIR), and the real Herdr window in a throwaway home adds it with `hc machine add` and shows
# main-grouped. The remote user has real Git checkouts (a main checkout, a nested repo, linked
# worktrees, a plain folder) open as spaces on that machine; this computer has spaces too, and no
# groups file. Checked, with a screenshot each:
#
#   1. no groups file anywhere: both machines show the shipped flat order, no group headers, and
#      the dim note beside the header's +;
#   2. a groups file in the remote user's home (folder and id groups): the remote section shows
#      the grouped order with its group headers drawn, no note; this computer stays flat;
#   3. that file made invalid: the remote section draws no group headers and the note is back;
#      this computer stays flat.
#
# Linux only. Needs Docker (without sudo), OpenSSH's ssh and ssh-keygen, git, jq, Node.js, Xvfb
# and a software Vulkan driver. Nothing outside the throwaway home, the container and its image
# is touched; ssh reads only the sandbox's own config, key and known_hosts.
#
#   herdr-remote-smoke.sh BIN_DIR [OUT_DIR]   BIN_DIR from herdr-install.sh; OUT_DIR gets
#                                             screenshots and logs (default: .build/herdr-remote)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib.sh
. "$ROOT/scripts/lib.sh"
bin="$(cd "${1:?usage: herdr-remote-smoke.sh BIN_DIR [OUT_DIR]}" && pwd)"
out="${2:-$ROOT/.build/herdr-remote}"
[ "$(uname -s)" = Linux ] || die 'Linux only'
app="$bin/herdr-app"
if [ ! -x "$app" ] || [ ! -x "$bin/herdr-core" ]; then die "herdr-app and herdr-core expected in $bin"; fi
for tool in Xvfb docker ssh ssh-keygen; do command -v "$tool" >/dev/null || die "requires $tool"; done
docker info >/dev/null 2>&1 || die 'requires a Docker daemon this user can reach'
# Resolved now: PATH is narrowed to the binaries under test below.
jq_bin="$(command -v jq)" || die 'requires jq'
git_bin="$(command -v git)" || die 'requires git'
node="$(command -v node)" || die 'requires node'
ssh_bin="$(command -v ssh)" docker_bin="$(command -v docker)"
jq() { "$jq_bin" "$@"; }
git() { "$git_bin" "$@"; }
docker() { "$docker_bin" "$@"; }
mkdir -p "$out"
out="$(cd "$out" && pwd)"

# The remote machine's image: Debian with sshd and git, pinned by digest.
BASE_IMAGE='debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0'
MACHINE=e2e-remote
RUSER=dev
RHOME="/home/$RUSER"

sandbox="$(make_sandbox)"
tag="herdr-grouped-spaces-e2e-remote:${sandbox##*.}"
tag="$(printf '%s' "$tag" | tr '[:upper:]' '[:lower:]')"
container='' xvfb_pid='' app_pid='' sandboxed=''
# Set at once, so a failure anywhere below still removes the sandbox, container and image. The core
# is stopped only once the sandbox environment is exported: the stop can then only reach the core
# this run started inside the sandbox, never the developer's own.
cleanup() {
  [ -z "$sandboxed" ] || with_timeout 20 "$bin/herdr-core" server stop >/dev/null 2>&1 || true
  [ -z "$app_pid" ] || kill "$app_pid" 2>/dev/null || true
  [ -z "$xvfb_pid" ] || kill "$xvfb_pid" 2>/dev/null || true
  if [ -n "$container" ]; then
    docker logs "$container" >"$out/sshd.log" 2>&1 || true
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
  docker image rm -f "$tag" >/dev/null 2>&1 || true
  wait 2>/dev/null || true
  remove_sandbox "$sandbox"
}
trap cleanup EXIT
sandbox_env "$sandbox"
sandboxed=1
unset SSH_AUTH_SOCK WAYLAND_DISPLAY
# ssh reads ~/.ssh from the account's real home, not $HOME: a wrapper first on PATH points it at
# the sandbox's own config, so the developer's keys, agent and known_hosts are never used.
mkdir -p "$sandbox/bin"
ln -s "$git_bin" "$sandbox/bin/git"
printf '#!/bin/sh\nexec %q -F %q "$@"\n' "$ssh_bin" "$sandbox/ssh/config" >"$sandbox/bin/ssh"
chmod +x "$sandbox/bin/ssh"
PATH="$sandbox/bin:$bin:$(system_path)"
export PATH
private_dir "$sandbox/run"
private_dir "$sandbox/ssh"

group 'Remote machine: container with sshd and the pinned herdr-core'
ctx="$sandbox/image"
mkdir "$ctx"
ssh-keygen -q -t ed25519 -N '' -C e2e-client -f "$sandbox/ssh/id_ed25519"
ssh-keygen -q -t ed25519 -N '' -C e2e-host -f "$ctx/ssh_host_ed25519_key"
cp -- "$sandbox/ssh/id_ed25519.pub" "$ctx/authorized_keys"
# The binary herdr-install.sh verified against .herdr-version, copied, never downloaded again.
cp -- "$bin/herdr-core" "$ctx/herdr-core"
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
# remote <script>: run a shell script as the remote user, in its home.
remote() { docker exec -i -u "$RUSER" -w "$RHOME" -e HOME="$RHOME" "$container" bash -euo pipefail -s; }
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
endgroup

# Personal mods and layouts go in before the first start, as a person would install them.
mkdir -p "$HERDR_APP_HOME/mods" "$HERDR_APP_HOME/layouts"
cp -R -- "$ROOT/mods/grouped-spaces" "$HERDR_APP_HOME/mods/"
cp -- "$ROOT/layouts/main-grouped.json" "$HERDR_APP_HOME/layouts/"
for rc in .bashrc .bash_profile; do printf '%s\n' "PS1='\\w \\\$ '" >"$HOME/$rc"; done
export SHELL=/bin/bash
printf '{"frame.welcomed":"skipped"}\n' >"$HERDR_APP_HOME/shared.json"

Xvfb -displayfd 9 -screen 0 1280x800x24 -nolisten tcp 9>"$sandbox/display" >"$out/xvfb.log" 2>&1 &
xvfb_pid=$!
for _ in $(seq 50); do [ -s "$sandbox/display" ] && break; sleep 0.1; done
[ -s "$sandbox/display" ] || die "Xvfb did not start (see $out/xvfb.log)"
DISPLAY=":$(tr -d '[:space:]' <"$sandbox/display")"
export DISPLAY
"$app" >"$out/herdr-app.log" 2>&1 &
app_pid=$!

status_json() { with_timeout 20 "$app" status 2>>"$out/status.log"; }
do_cmd() { with_timeout 20 "$app" 'do' "$1" "$2"; }
deadline=$((SECONDS + 60))
until status_json >"$sandbox/status.json"; do
  kill -0 "$app_pid" 2>/dev/null || { cat "$out/herdr-app.log" >&2; die 'herdr-app exited during start'; }
  [ "$SECONDS" -lt "$deadline" ] || { cat "$out/herdr-app.log" "$out/status.log" >&2; die 'herdr-app window did not answer status within 60 s'; }
  sleep 1
done

failures=0
fail() { annotate error "${2:-}" "$1"; failures=$((failures + 1)); }

group "Add the remote machine: hc machine add $target --name $MACHINE"
with_timeout 60 hc machine add "$target" --name "$MACHINE" --json | tee "$out/machine-add.json" || die "hc machine add $target failed"
deadline=$((SECONDS + 60))
while :; do
  state="$(with_timeout 20 hc machine ls --json 2>/dev/null | jq -r --arg m "$MACHINE" '.machines[]? | select(.name == $m) | .state // empty' || true)"
  [ "$state" = ready ] || [ "$state" = connected ] && break
  [ "$SECONDS" -lt "$deadline" ] || { with_timeout 20 hc machine ls --json >&2 || true; die "machine $MACHINE is '$state', not connected after 60 s"; }
  sleep 1
done
with_timeout 20 hc machine ls --json >"$out/machines.json"
printf 'Machine %s: %s\n' "$MACHINE" "$state"
endgroup

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=Smoke GIT_AUTHOR_EMAIL=smoke@example.invalid
export GIT_COMMITTER_NAME=Smoke GIT_COMMITTER_EMAIL=smoke@example.invalid
work="$sandbox/work"
mkdir -p "$work/scratch"
git init -q -b main "$work/tool" && git -C "$work/tool" commit -q --allow-empty -m init
git -C "$work/tool" worktree add -q -b fix "$work/tool-fix"

# new_space <machine or ''> <name> <folder>: its id.
new_space() {
  do_cmd space.new "$(jq -cn --arg m "$1" --arg name "$2" --arg folder "$3" '{name: $name, folder: $folder, machine: $m, focus: false}')" |
    jq -er '.space'
}
group 'Spaces on both machines'
# Created out of order, so both the shipped nesting and the groups have something to do.
new_space '' tool-fix "$work/tool-fix" >/dev/null
new_space '' scratch "$work/scratch" >/dev/null
new_space '' tool "$work/tool" >/dev/null
for s in notes:work/notes feature-x:.herdr/worktrees/src/feature-x redesign:work/website-redesign \
  website:work/website private:work/acme/src/private acme:work/acme/src; do
  id="$(new_space "$MACHINE" "${s%%:*}" "$RHOME/${s#*:}")" || die "space.new ${s%%:*} on $MACHINE failed"
  [ "${s%%:*}" != notes ] || notes="$id"
done
# The list is taller than its block: the active space is kept in view, so the remote section,
# which ends with notes in every order checked here, shows whole in the screenshots.
do_cmd space.select "$(jq -cn --arg id "$notes" '{id: $id}')" >/dev/null
with_timeout 20 "$app" ls >"$out/ls-created.json"
jq -c '[.spaces[] | {name, machine, id}]' "$out/ls-created.json"
endgroup

# order <machine or ''>: the space names of that machine, in the window's order.
order() { with_timeout 20 "$app" ls | jq -r --arg m "$1" '[.spaces[] | select((.machine // "") == $m) | .name] | join(" ")'; }
local_shipped='scratch tool tool-fix'
remote_shipped='notes website redesign private acme feature-x'
remote_grouped='acme feature-x private website redesign notes'
remote_created='notes feature-x redesign website private acme'

# wait_order <machine> <expected> <label> <order before>: wait up to 20 s for the expected order.
# Any other order, except the one before, that holds for 3 s and a second later is the answer.
wait_order() {
  local got='' last='' since=$SECONDS deadline=$((SECONDS + 20))
  while :; do
    got="$(order "$1")"
    [ "$got" = "$last" ] || { last="$got" since=$SECONDS; }
    if [ "$got" = "$2" ] || [ "$SECONDS" -ge "$deadline" ]; then break; fi
    if [ "$got" != "$4" ] && [ $((SECONDS - since)) -ge 3 ]; then sleep 1; got="$(order "$1")"; break; fi
    sleep 0.5
  done
  printf '%s (%s): %s\n' "${1:-This computer}" "$3" "$got"
  [ "$got" = "$2" ] || fail "${1:-This computer} ($3): order is '$got', expected '$2'" mods/grouped-spaces/main.js
}

# show <label>: start main-grouped fresh (its mods read the groups files at once), check that it
# shows without errors and save a screenshot.
show() {
  do_cmd layout.switch '{"name":"main"}' >/dev/null
  do_cmd layout.switch '{"name":"main-grouped"}' >/dev/null
  local deadline=$((SECONDS + 30)) shown=''
  while :; do
    shown="$(status_json | jq -r '.layout // empty' 2>/dev/null || true)"
    [ "$shown" = main-grouped ] || [ "$SECONDS" -ge "$deadline" ] && break
    sleep 1
  done
  sleep 3 # mods report errors shortly after the first frame; reads and git checks settle
  status_json >"$out/status-$1.json" || true
  [ "$(jq -r '.layout // empty' "$out/status-$1.json")" = main-grouped ] || fail "$1: Herdr does not show main-grouped" layouts/main-grouped.json
  jq -e '.errors | type == "array" and length == 0' "$out/status-$1.json" >/dev/null ||
    fail "$1: Herdr reports errors: $(jq -c '.errors' "$out/status-$1.json" 2>/dev/null)" layouts/main-grouped.json
}
shot() { with_timeout 20 "$app" shot "$out/shot-$1.png" >/dev/null || fail "no screenshot for $1"; }

# Group dot colors nothing else in the window uses: finding them proves headers are drawn.
acme_color='#3b6fd8' website_color='#2f9e6e'
header_pixels() { "$node" "$ROOT/scripts/png-tool.mjs" count "$out/shot-$1.png" 0 70 268 330 "$acme_color" "$website_color"; }
# The note just left of the header's +: pixels in its box other than the background.
note_pixels() { "$node" "$ROOT/scripts/png-tool.mjs" ink "$out/shot-$1.png" 205 50 30 22; }

group '1. No groups file on either machine'
show flat
wait_order "$MACHINE" "$remote_shipped" 'no file' "$remote_created"
wait_order '' "$local_shipped" 'no file' 'tool-fix scratch tool'
shot flat
endgroup

group '2. Groups file in the remote home'
ids="$(with_timeout 20 "$app" ls | jq -c --arg m "$MACHINE" '[.spaces[] | select(.machine == $m) | {(.name): .id}] | add')"
printf 'Remote ids: %s\n' "$ids"
# acme by folders and main; website by ids, one with and one without the "<machine>/" prefix.
# bait holds this computer's tool checkout: if the remote file reached this computer's spaces,
# they would turn into "tool tool-fix scratch".
jq -n --argjson ids "$ids" --arg home "$RHOME" --arg m "$MACHINE/" --arg work "$work" --arg acme "$acme_color" --arg website "$website_color" '{
  schema: 1, generator: "herdr-remote-smoke",
  groups: [
    {id: "acme", title: "Acme", color: $acme, main: "\($home)/work/acme/src", folders: ["\($home)/work/acme"]},
    {id: "website", title: "Website", color: $website,
     spaces: [($ids.website | ltrimstr($m)), ($m + ($ids.redesign | ltrimstr($m)))]},
    {id: "bait", title: "Bait", folders: ["\($work)/tool"]}
  ]}' >"$out/groups.json"
remote <<EOF
cat >.config/herdr-grouped-spaces/groups.json.tmp <<'JSON'
$(cat "$out/groups.json")
JSON
mv .config/herdr-grouped-spaces/groups.json.tmp .config/herdr-grouped-spaces/groups.json
EOF
[ ! -e "$HOME/.config/herdr-grouped-spaces/groups.json" ] || die 'this computer has a groups file'
show grouped
wait_order "$MACHINE" "$remote_grouped" 'remote file' "$remote_shipped"
wait_order '' "$local_shipped" 'remote file only' "$local_shipped"
shot grouped
endgroup

group '2b. Remote file written for a newer schema compatible with 1'
# Readable by schema 1: the same groups show, unknown fields are ignored, and the note says so.
jq '.schema = 2 | .compatible = 1 | .later = {} | .groups[0].icon = "rocket"' "$out/groups.json" >"$out/groups-v2.json"
remote <<EOF
cat >.config/herdr-grouped-spaces/groups.json.tmp <<'JSON'
$(cat "$out/groups-v2.json")
JSON
mv .config/herdr-grouped-spaces/groups.json.tmp .config/herdr-grouped-spaces/groups.json
EOF
show newer
wait_order "$MACHINE" "$remote_grouped" 'compatible newer file' "$remote_grouped"
wait_order '' "$local_shipped" 'remote file only' "$local_shipped"
shot newer
endgroup

group '3. Remote groups file made invalid'
remote <<'EOF'
printf '{"schema": 1, "groups": [{"id": "acme"}]}\n' >.config/herdr-grouped-spaces/groups.json.tmp
mv .config/herdr-grouped-spaces/groups.json.tmp .config/herdr-grouped-spaces/groups.json
EOF
show invalid
# The flat order of the order the groups saved: the shipped sidebar keeps it (worktrees already
# sit under their checkouts), so the fallback is told by the headers and the note below.
wait_order "$MACHINE" "$remote_grouped" 'invalid file' "$remote_grouped"
wait_order '' "$local_shipped" 'remote file only' "$local_shipped"
shot invalid
endgroup

group 'Group headers and the note'
for label in flat grouped newer invalid; do printf 'Group dot pixels (%s): %s\n' "$label" "$(header_pixels "$label")"; done
for label in grouped newer; do
  jq -e 'all(.[]; . >= 20)' <<<"$(header_pixels "$label")" >/dev/null ||
    fail "$label: remote group headers are not drawn (dot pixels: $(header_pixels "$label"))" mods/grouped-spaces/main.js
done
for label in flat invalid; do
  jq -e 'all(.[]; . == 0)' <<<"$(header_pixels "$label")" >/dev/null ||
    fail "$label: group colors are drawn without a usable file: $(header_pixels "$label")" mods/grouped-spaces/main.js
done
# Without a usable file anywhere (1), with a compatible newer one (2b) and with an invalid one (3)
# the note shows; with the remote file usable (2) a missing local file is not worth one. A drawn
# "i" in a circle is about 70 pixels.
for label in flat grouped newer invalid; do
  n="$(note_pixels "$label")"
  printf 'Note pixels (%s): %s\n' "$label" "$n"
  if [ "$label" = grouped ]; then
    [ "$n" -eq 0 ] || fail "grouped: a note beside the header's + ($n pixels), but the remote file is usable" mods/grouped-spaces/main.js
  else
    [ "$n" -ge 20 ] || fail "$label: no note beside the header's + ($n pixels)" mods/grouped-spaces/main.js
  fi
done
endgroup

sed $'s/\x1b\\[[0-9;]*m//g' "$out/herdr-app.log" >"$sandbox/app.log"
log_errors="$(grep ' ERROR ' "$sandbox/app.log" | grep -vF 'Found no xinput mouse pointers' | sort -u -k3 | head -n 20 || true)"
[ -z "$log_errors" ] || fail "Errors in the Herdr log: $(printf '%s' "$log_errors" | tr '\n' ' ')"

[ "$failures" -eq 0 ] || die "$failures problem(s) found; screenshots and logs in $out"
printf 'Grouped Spaces works on remote machine %s; screenshots in %s\n' "$MACHINE" "$out"
