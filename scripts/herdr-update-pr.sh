#!/usr/bin/env bash
# Publish the prepared, checked tree on the reserved bot branch without rewriting its history.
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
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/master)" ] || {
  echo 'master changed since the compatibility check; wait for the next daily run' >&2
  exit 1
}
parent=HEAD
parents=(-p HEAD)
if [ -n "$(git ls-remote --heads origin "refs/heads/$branch")" ]; then
  git fetch origin "$branch"
  parent="$(git rev-parse FETCH_HEAD)"
  # Record the tested master as well, keeping the PR diff scoped to the release update.
  parents=(-p "$parent" -p HEAD)
fi
git add -- base mods layouts .herdr-version README.md
tree="$(git write-tree)"
if [ "$tree" != "$(git rev-parse "$parent^{tree}")" ]; then
  commit="$(git commit-tree "$tree" "${parents[@]}" -m "$title")"
  git push origin "$commit:refs/heads/$branch"
fi
body="Daily compatibility checks passed with app $APP_VERSION and core $CORE_VERSION: $RUN_URL

The app defaults were merged with scripts/rebase-herdr.sh when the app changed; both component pins come from scripts/herdr-install.sh pin. Node tests and mod lint passed. Review the upstream changes and the PR's pinned Herdr CI before merging."
number="$(gh pr list --state open --head "$branch" --base master --json number --jq '.[0].number // empty')"
if [ -n "$number" ]; then
  gh pr edit "$number" --title "$title" --body "$body"
  if [ "$(gh pr view "$number" --json isDraft --jq .isDraft)" != true ]; then
    gh pr ready "$number" --undo
  fi
else
  gh pr create --draft --head "$branch" --base master --title "$title" --body "$body"
fi
