#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Move Grouped Spaces to another Herdr release: fetch that tag's shipped spaces mod and main layout
# into base/<version>/ (with SOURCE.json), 3-way merge the shipped changes into
# mods/grouped-spaces/main.js (git merge-file --diff3), regenerate layouts/main-grouped.json and
# bump .herdr-version and the README. Conflicts are left in main.js with diff3 markers.
#
#   scripts/rebase-herdr.sh <version>     e.g. 0.1.19
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
UPSTREAM=https://github.com/herdrdev/herdr-app
RAW=https://raw.githubusercontent.com/herdrdev/herdr-app
new="${1:?usage: rebase-herdr.sh <version>}"
[[ "$new" =~ ^[0-9]+(\.[0-9]+)*$ ]] || die "unexpected version '$new'"
for tool in git jq node curl sha256sum; do command -v "$tool" >/dev/null || die "requires $tool"; done
old="$(awk '$1 == "app" { print $2 }' .herdr-version)"
[ -n "$old" ] || die '.herdr-version has no app line'
[ "$old" != "$new" ] || die "already on $new"
[ -f "base/$old/spaces/main.js" ] || die "base/$old is missing"
[ ! -e "base/$new" ] || die "base/$new already exists"
git diff HEAD --quiet -- mods layouts .herdr-version README.md || die 'commit or stash your changes to mods/, layouts/, .herdr-version and README.md first'

fetch() {
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
    --retry 5 --retry-all-errors --connect-timeout 20 --max-time 120 "$@"
}

commit="$(git ls-remote "$UPSTREAM" "refs/tags/v$new^{}" "refs/tags/v$new" | awk 'NR == 1 || /\^\{\}$/ { c = $1 } END { print c }')"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "no tag v$new in $UPSTREAM"

staging="$(mktemp -d)"
trap 'rm -rf -- "$staging"' EXIT
declare -A upstream=(
  [spaces/main.js]=defaults/mods/spaces/main.js
  [spaces/mod.json]=defaults/mods/spaces/mod.json
  [layouts/main.json]=defaults/layouts/main.json
)
files='{}'
for path in spaces/main.js spaces/mod.json layouts/main.json; do
  mkdir -p "$staging/$(dirname "$path")"
  fetch "$RAW/$commit/${upstream[$path]}" --output "$staging/$path"
  sum="$(sha256sum "$staging/$path" | cut -d' ' -f1)"
  files="$(jq --arg p "$path" --arg u "${upstream[$path]}" --arg s "$sum" '.[$p] = {upstream: $u, sha256: $s}' <<<"$files")"
done
jq -n --arg repo "$UPSTREAM" --arg tag "v$new" --arg commit "$commit" --argjson files "$files" \
  '{repository: $repo, tag: $tag, commit: $commit, license: "Apache-2.0", files: $files}' >"$staging/SOURCE.json"
mv -- "$staging" "base/$new"
# From here on a failure leaves base/$new behind, and a rerun refuses while it exists.
trap 'status=$?; [ "$status" -eq 0 ] || printf "rebase-herdr.sh: stopped; remove base/%s and restore the files above (git checkout -- mods layouts .herdr-version README.md) before a rerun\n" "$new" >&2' EXIT
printf 'Fetched %s v%s (%s) into base/%s\n' "$UPSTREAM" "$new" "${commit:0:8}" "$new"

# Pin the release CI tests with: the app line from the upstream manifest, for linux-x86_64 and every
# other target the old line pinned (<target>=<sha256>); core stays unless the new app needs a newer one.
manifest="$(fetch "https://releases.herdr.dev/app/$new/manifest.json")"
sha="$(jq -er '.targets["linux-x86_64"].sha256' <<<"$manifest")"
[[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die "app $new linux-x86_64: unexpected SHA-256 '$sha'"
line="app $new $sha"
while read -r target; do
  if sha="$(jq -er --arg t "$target" '.targets[$t].sha256' <<<"$manifest")"; then
    [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || die "app $new $target: unexpected SHA-256 '$sha'"
    line="$line $target=$sha"
  else
    annotate warning .herdr-version "app $new has no $target build; its pin is dropped"
  fi
done < <(awk '$1 == "app" { for (i = 4; i <= NF; i++) { split($i, kv, "="); print kv[1] } }' .herdr-version)
core_min="$(jq -r '.core_min // "0"' <<<"$manifest")"
awk -v line="$line" '$1 == "app" { $0 = line } { print }' .herdr-version >.herdr-version.tmp
mv -- .herdr-version.tmp .herdr-version
core="$(awk '$1 == "core" { print $2 }' .herdr-version)"
if [ "$(printf '%s\n%s\n' "$core_min" "$core" | sort -V | head -n1)" != "$core_min" ]; then
  annotate warning .herdr-version "app $new needs core >= $core_min; update the core line (scripts/herdr-install.sh pin)"
fi

# The provenance header names the base it was derived from.
sed -i -e "s|^// Derived from Herdr $old defaults/mods/spaces/main.js|// Derived from Herdr $new defaults/mods/spaces/main.js|" \
  -e "s|^// (github.com/herdrdev/herdr-app, commit [0-9a-f]*, Apache-2.0).|// (github.com/herdrdev/herdr-app, commit ${commit:0:8}, Apache-2.0).|" \
  mods/grouped-spaces/main.js
# Only the provenance table names the base version.
sed -i "/^| \`\(base\/\|mods\/grouped-spaces\/main.js\|layouts\/main-grouped.json\)/s/${old//./\\.}/$new/g" README.md

node scripts/make-layout.mjs "$new"

status=0
git merge-file --diff3 -L grouped-spaces -L "herdr $old" -L "herdr $new" \
  mods/grouped-spaces/main.js "base/$old/spaces/main.js" "base/$new/spaces/main.js" || status=$?
# merge-file exits with the number of conflicts (capped at 127); 128 and up are its own errors.
if [ "$status" -ge 128 ]; then
  die "git merge-file failed (exit $status)"
elif [ "$status" -ne 0 ]; then
  annotate error mods/grouped-spaces/main.js "$status conflict(s): resolve the diff3 markers, keeping every grouped-spaces: hook"
fi
cmp -s "base/$old/spaces/mod.json" "base/$new/spaces/mod.json" ||
  annotate warning mods/grouped-spaces/mod.json "the shipped spaces/mod.json changed; compare it with ours"

cat <<EOF
Next:
  1. Resolve any conflicts in mods/grouped-spaces/main.js.
  2. Run: node --test && node scripts/lint.mjs, then the Herdr check and smoke test (CONTRIBUTING.md).
  3. Update RECIPE.md if the shipped sidebar changed, and replace preview.png from the smoke run.
  4. Remove the old base: git rm -r base/$old
EOF
trap - EXIT
exit "$((status > 0 ? 1 : 0))"
