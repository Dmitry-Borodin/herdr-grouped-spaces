#!/usr/bin/env bash
# Open/comment a recurring CI issue, or close it after recovery. GH_TOKEN/GH_REPO come from CI.
set -euo pipefail
title="${1:?usage: ci-issue.sh TITLE success|failure BODY}"
result="${2:?missing result}"
body="${3:?missing body}"
number="$(gh issue list --state open --search "\"$title\" in:title" --json number,title \
  --jq 'map(select(.title == '"$(jq -Rn --arg title "$title" '$title')"'))[0].number // empty')"
if [ "$result" = success ]; then
  if [ -n "$number" ]; then gh issue close "$number" --comment "$body"; fi
elif [ -n "$number" ]; then
  gh issue comment "$number" --body "$body"
else
  gh issue create --title "$title" --body "$body"
fi
