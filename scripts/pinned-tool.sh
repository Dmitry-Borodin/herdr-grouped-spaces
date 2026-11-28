#!/usr/bin/env bash
# Download a pinned lint or scan tool from its official release, verify its SHA-256 and print its
# path. Tools are cached in .build/tools; nothing is installed system-wide.
#
#   pinned-tool.sh actionlint|zizmor|gitleaks
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/lib.sh
. "$ROOT/scripts/lib.sh"
name="${1:?usage: pinned-tool.sh actionlint|zizmor|gitleaks}"
case "$(uname -sm)" in
  'Linux x86_64') arch=amd64 ;;
  'Linux aarch64') arch=arm64 ;;
  *) die 'unsupported platform; tools are pinned for Linux x86_64 and aarch64' ;;
esac
case "$name" in
  actionlint)
    version=1.7.12
    # https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_checksums.txt
    case "$arch" in
      amd64) checksum=8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8 ;;
      arm64) checksum=325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6 ;;
    esac
    url="https://github.com/rhysd/actionlint/releases/download/v$version/actionlint_${version}_linux_$arch.tar.gz"
    ;;
  zizmor)
    version=1.31.1
    # Official release API assets[].digest values (no checksum manifest):
    # https://api.github.com/repos/zizmorcore/zizmor/releases/tags/v1.31.1
    case "$arch" in
      amd64) checksum=d185f726bdaf92df78273217dfdd24ebcd6b0ef48cf3ce776ff5762b6e138c99 triple=x86_64-unknown-linux-gnu ;;
      arm64) checksum=37eebbd5762a44f262d94875431b14a6d2402991e90a685113ea97b8b41be833 triple=aarch64-unknown-linux-gnu ;;
    esac
    url="https://github.com/zizmorcore/zizmor/releases/download/v$version/zizmor-$triple.tar.gz"
    ;;
  gitleaks)
    version=8.30.1
    # https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_checksums.txt
    case "$arch" in
      amd64) checksum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb gl_arch=x64 ;;
      arm64) checksum=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 gl_arch=arm64 ;;
    esac
    url="https://github.com/gitleaks/gitleaks/releases/download/v$version/gitleaks_${version}_linux_$gl_arch.tar.gz"
    ;;
  *) die "unknown pinned tool: $name" ;;
esac
tools="$ROOT/.build/tools"
tool="$tools/$name-$version-$arch"
if [ ! -x "$tool" ]; then
  mkdir -p "$tools"
  download="$(mktemp -d "$tools/$name.XXXXXX")"
  trap 'rm -rf -- "$download"' EXIT
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
    --retry 5 --retry-all-errors --connect-timeout 20 --max-time 300 \
    "$url" --output "$download/archive"
  printf '%s  %s\n' "$checksum" "$download/archive" | sha256sum --check --status ||
    die "$name $version: SHA-256 mismatch"
  tar -xzf "$download/archive" -C "$download" "$name"
  install -m 0755 "$download/$name" "$download/tool"
  mv -- "$download/tool" "$tool"
fi
case "$name" in
  actionlint) actual="$("$tool" -version)"; expected="$version" ;;
  zizmor) actual="$("$tool" --version)"; expected="zizmor $version" ;;
  gitleaks) actual="$("$tool" version)"; expected="$version" ;;
esac
[ "${actual%%$'\n'*}" = "$expected" ] || die "unexpected $name version: ${actual%%$'\n'*}"
printf '%s\n' "$tool"
