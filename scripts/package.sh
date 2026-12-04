#!/usr/bin/env bash
# Build the release archives for both browsers.
#   ipflag.zip          Chrome, top-level ipflag/ folder (Load unpacked)
#   ipflag-firefox.zip  Firefox, manifest.json at the root (Load Temporary Add-on)
#
# Usage: scripts/package.sh [chrome|firefox|all]   (default: all)

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec python3 "$ROOT/scripts/build.py" "${@:-all}"
