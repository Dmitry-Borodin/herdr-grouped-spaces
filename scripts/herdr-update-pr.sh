#!/usr/bin/env bash
# Publish one release commit from tested master, preserving maintainer work on the same release.
# GH_TOKEN must be an App token so pushes and PRs start the repository's CI.
set -euo pipefail
: "${APP_VERSION:?missing app version}" "${CORE_VERSION:?missing core version}" "${RUN_URL:?missing run URL}"
branch=bot/herdr-update
title="Move to Herdr $APP_VERSION"
git config --replace-all credential.helper ''
git config --add credential.helper '!gh auth git-credential'
git config user.name 'Herdr bot'
git config user.email 'herdr-bot@users.noreply.github.com'
git fetch origin master
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/master)" ]; then
  echo '::notice::master changed since the compatibility check; wait for the next daily run'
  echo 'skipped=true' >>"$GITHUB_OUTPUT"
  exit 0
fi
# Closing an unmerged PR declines that app/core pair, even after the bot branch moves on.
closed="$(gh pr list --state closed --head "$branch" --limit 100 \
  --json headRefOid,mergedAt --jq '.[] | select(.mergedAt == null) | .headRefOid // empty')"
for sha in $closed; do
  git fetch origin "$sha"
  if [ "$(git show "$sha:.herdr-version" | awk '$1 == "app" || $1 == "core" { print $1, $2 }')" = \
       "$(awk '$1 == "app" || $1 == "core" { print $1, $2 }' .herdr-version)" ]; then
    echo '::notice::An unmerged PR for this app/core pair was closed; leaving the release declined'
    exit 0
  fi
done
remote="$(git ls-remote --heads origin "refs/heads/$branch" | cut -f1)"
pins="$(awk '$1 == "app" || $1 == "core"' .herdr-version)"
changed=true
if [ -n "$remote" ]; then
  git fetch origin "$remote"
  if [ "$(git show "$remote:.herdr-version" | awk '$1 == "app" || $1 == "core"')" = "$pins" ]; then
    changed=false
  fi
fi
if [ "$changed" = true ]; then
  git add -- base mods layouts .herdr-version README.md
  git commit -m "$title"
  git push --force-with-lease="refs/heads/$branch:$remote" origin "HEAD:refs/heads/$branch"
fi
number="$(gh pr list --state open --head "$branch" --json number --jq '.[0].number // empty')"
release_line="Daily compatibility checks passed with app $APP_VERSION and core $CORE_VERSION: $RUN_URL"
if [ -z "$number" ]; then
  body="$release_line

The app defaults were merged with scripts/rebase-herdr.sh when the app changed; both component pins come from scripts/herdr-install.sh pin. Node tests and mod lint passed. Review the upstream changes and the PR's pinned Herdr CI before merging."
  gh pr create --draft --head "$branch" --base master --title "$title" --body "$body"
elif [ "$changed" = true ]; then
  body="$(gh pr view "$number" --json body --jq .body)"
  body="$(awk -v line="$release_line" '/^Daily compatibility checks passed with app / { $0 = line } { print }' <<<"$body")"
  gh pr edit "$number" --title "$title" --body "$body"
fi
