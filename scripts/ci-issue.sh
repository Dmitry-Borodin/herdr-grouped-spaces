#!/usr/bin/env bash
# Reconcile a bot-owned CI issue; "available" opens once without recurring comments.
set -euo pipefail
title="${1:?usage: ci-issue.sh TITLE success|available|failure BODY}"
result="${2:?missing result}"
body="${3:?missing body}"
issues="$(gh api --paginate 'repos/{owner}/{repo}/issues?state=open&per_page=100' | \
  jq -r --arg title "$title" \
    '.[] | select(.pull_request == null and .user.login == "github-actions[bot]" and .title == $title) | .number')"
number=${issues%%$'\n'*}
if [ "$result" = success ]; then
  if [ -n "$number" ]; then gh issue close "$number" --comment "$body"; fi
elif [ -n "$number" ]; then
  if [ "$result" != available ]; then gh issue comment "$number" --body "$body"; fi
else
  gh issue create --title "$title" --body "$body"
fi
