#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Update Grouped Spaces: pull this checkout (fast-forward only), then install it with install.sh.
#
#   ./update.sh [--no-switch]
set -euo pipefail
src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
git -C "$src" pull --ff-only
exec "$src/install.sh" "$@"
