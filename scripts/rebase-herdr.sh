#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Move Grouped Spaces to another Herdr release: fetch that tag's shipped sheet-side mod (every file
# in defaults/mods/sheet-side/) and main layout into base/<version>/ (with SOURCE.json); 3-way merge
# the shipped changes into each copy in mods/grouped-spaces/ (git merge-file --diff3), copy files
# new upstream, drop copies of removed ones, regenerate layouts/main-grouped.json and bump
# .herdr-version and the README. Conflicts are left in the mod's files with diff3 markers; a file
# removed upstream that has local hooks is a conflict too.
#
#   scripts/rebase-herdr.sh <version>     e.g. 0.1.19
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
UPSTREAM=https://github.com/herdrdev/herdr-app
SHEET=defaults/mods/sheet-side
new="${1:?usage: rebase-herdr.sh <version>}"
[[ "$new" =~ ^[0-9]+(\.[0-9]+)*$ ]] || die "unexpected version '$new'"
for tool in git jq node curl sha256sum; do command -v "$tool" >/dev/null || die "requires $tool"; done
old="$(awk '$1 == "app" { print $2 }' .herdr-version)"
[ -n "$old" ] || die '.herdr-version has no app line'
[ "$old" != "$new" ] || die "already on $new"
[ -f "base/$old/SOURCE.json" ] || die "base/$old is missing"
[ ! -e "base/$new" ] || die "base/$new already exists"
git diff HEAD --quiet -- mods layouts .herdr-version README.md || die 'commit or stash your changes to mods/, layouts/, .herdr-version and README.md first'

fetch() {
  curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
    --retry 5 --retry-all-errors --connect-timeout 20 --max-time 120 "$@"
}

staging="$(mktemp -d)"
trap 'rm -rf -- "$staging"' EXIT
# The tag's commit alone (a shallow fetch, about 13 MB at v0.1.20).
src="$staging/upstream.git"
git init -q --bare "$src"
git -C "$src" fetch -q --depth 1 "$UPSTREAM" "refs/tags/v$new" || die "cannot fetch tag v$new from $UPSTREAM"
commit="$(git -C "$src" rev-parse 'FETCH_HEAD^{commit}')"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "no tag v$new in $UPSTREAM"

# The inventory: every file of the shipped sheet-side mod at that commit, and the main layout.
# Listed in full first, so a failed listing never passes for a short one.
LAYOUT=defaults/layouts/main.json
declare -A upstream=()
git -C "$src" ls-tree "$commit" "$SHEET/" "$LAYOUT" >"$staging/listing" || die "cannot list $SHEET and $LAYOUT at v$new"
while IFS=$'\t' read -r meta from; do
  # <mode> <type> <object>: only regular files (a symlink is a blob too, mode 120000).
  case "$meta" in
    '100644 blob '* | '100755 blob '*) ;;
    *) die "$from in v$new is not a regular file ($meta); extend rebase-herdr.sh" ;;
  esac
  if [ "$from" = "$LAYOUT" ]; then upstream[layouts/main.json]="$from"; else upstream[sheet-side/${from##*/}]="$from"; fi
done <"$staging/listing"
[ -n "${upstream[sheet-side/main.js]:-}" ] || die "v$new has no $SHEET/main.js"
[ -n "${upstream[layouts/main.json]:-}" ] || die "v$new has no $LAYOUT"
files='{}'
for path in "${!upstream[@]}"; do
  mkdir -p "$staging/base/$(dirname "$path")"
  git -C "$src" show "$commit:${upstream[$path]}" >"$staging/base/$path" || die "cannot read ${upstream[$path]} at v$new"
  sum="$(sha256sum "$staging/base/$path" | cut -d' ' -f1)"
  files="$(jq --arg p "$path" --arg u "${upstream[$path]}" --arg s "$sum" '.[$p] = {upstream: $u, sha256: $s}' <<<"$files")"
done
jq -n --arg repo "$UPSTREAM" --arg tag "v$new" --arg commit "$commit" --argjson files "$files" \
  '{repository: $repo, tag: $tag, commit: $commit, license: "Apache-2.0", files: ($files | to_entries | sort_by(.key) | from_entries)}' >"$staging/base/SOURCE.json"
mv -- "$staging/base" "base/$new"
rm -rf -- "$staging"
# From here on a failure leaves base/$new behind, and a rerun refuses while it exists. Files this run
# copies into the mod (new upstream) are listed for removal too.
copied=()
# shellcheck disable=SC2317 # run by the EXIT trap
stopped() {
  local status=$?
  [ "$status" -eq 0 ] && return
  printf 'rebase-herdr.sh: stopped; before a rerun remove %s' "$ROOT/base/$new" >&2
  [ ${#copied[@]} -eq 0 ] || printf ' and the copied %s' "${copied[*]}" >&2
  printf ', and restore the files above (git checkout -- mods layouts .herdr-version README.md)\n' >&2
}
trap stopped EXIT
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

# The provenance headers of the changed copies name the base they were derived from.
for file in mods/grouped-spaces/*.js; do
  grep -q "^// Derived from Herdr $old " "$file" || continue
  sed -i -e "s|^// Derived from Herdr $old defaults/|// Derived from Herdr $new defaults/|" \
    -e "s|^// (github.com/herdrdev/herdr-app, commit [0-9a-f]*, Apache-2.0).|// (github.com/herdrdev/herdr-app, commit ${commit:0:8}, Apache-2.0).|" \
    "$file"
done
# Only the provenance table names the base version and its commit.
sed -i -e "/^| \`\(base\/\|mods\/grouped-spaces\/\|layouts\/main-grouped.json\)/s/${old//./\\.}/$new/g" \
  -e "/^| \`base\//s|herdrdev/herdr-app@[0-9a-f]*](https://github.com/herdrdev/herdr-app/tree/[0-9a-f]*)|herdrdev/herdr-app@${commit:0:8}](https://github.com/herdrdev/herdr-app/tree/$commit)|" \
  README.md

node scripts/make-layout.mjs "$new"

# Each shipped .js file: a copy unchanged since the old base takes the new one as is (the merge
# gives exactly that); a changed copy gets the shipped changes merged in; a new file is copied.
status=0
for base in "base/$new"/sheet-side/*.js; do
  file="${base##*/}" ours="mods/grouped-spaces/${base##*/}"
  if [ ! -e "$ours" ] && [ ! -L "$ours" ]; then
    # Listed for recovery once the copy has left a file there, also a partial one.
    if ! cp -- "$base" "$ours"; then
      if [ -f "$ours" ] && [ ! -L "$ours" ]; then copied+=("$ROOT/$ours"); fi
      die "cannot copy $base to $ours"
    fi
    copied+=("$ROOT/$ours")
    annotate notice "$ours" "new in Herdr $new; copied as shipped"
    continue
  fi
  if [ ! -e "base/$old/sheet-side/$file" ]; then
    annotate error "$ours" "not in the old base; compare it with base/$new/sheet-side/$file by hand"
    status=$((status + 1))
    continue
  fi
  conflicts=0
  git merge-file --diff3 -L grouped-spaces -L "herdr $old" -L "herdr $new" \
    "$ours" "base/$old/sheet-side/$file" "$base" || conflicts=$?
  # merge-file exits with the number of conflicts (capped at 127); 128 and up are its own errors.
  if [ "$conflicts" -ge 128 ]; then
    die "git merge-file $ours failed (exit $conflicts)"
  elif [ "$conflicts" -ne 0 ]; then
    annotate error "$ours" "$conflicts conflict(s): resolve the diff3 markers, keeping every grouped-spaces: hook"
    status=$((status + conflicts))
  fi
done
# A file Herdr no longer ships: an unchanged copy goes with it; one with hooks is a conflict.
for old_base in "base/$old"/sheet-side/*.js; do
  file="${old_base##*/}" ours="mods/grouped-spaces/${old_base##*/}"
  if [ -e "base/$new/sheet-side/$file" ] || [ ! -e "$ours" ]; then continue; fi
  if cmp -s "$old_base" "$ours"; then
    rm -- "$ours"
    annotate notice "$ours" "Herdr $new no longer ships sheet-side/$file; removed the unchanged copy"
  else
    annotate error "$ours" "Herdr $new no longer ships sheet-side/$file, but the copy has grouped-spaces: hooks; move them, then remove the file"
    status=$((status + 1))
  fi
done
for extra in "base/$new"/sheet-side/*; do
  case "${extra##*/}" in *.js | mod.json) ;; *) annotate warning "$extra" "shipped beside the mod's code; copy it into mods/grouped-spaces/ if the mod uses it" ;; esac
done
cmp -s "base/$old/sheet-side/mod.json" "base/$new/sheet-side/mod.json" ||
  annotate warning mods/grouped-spaces/mod.json "the shipped sheet-side/mod.json changed; compare it with ours"

cat <<EOF
Next:
  1. Resolve any conflicts in mods/grouped-spaces/.
  2. Run: node --test && node scripts/lint.mjs, then the Herdr check and smoke test (CONTRIBUTING.md).
  3. Update RECIPE.md if the shipped sidebar changed, and replace preview.png from the smoke run.
  4. Remove the old base: git rm -r base/$old
EOF
trap - EXIT
exit "$((status > 0 ? 1 : 0))"
