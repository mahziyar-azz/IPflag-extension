#!/usr/bin/env bash
# Build a clean release ZIP: ipflag.zip at the project root.
# The archive contains a single top-level folder so "extract" gives the user
# exactly the folder Chrome's "Load unpacked" wants.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="ipflag"
OUT="$ROOT/$NAME.zip"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/$NAME"

# Copy the project, leaving dev-only artefacts behind.
( cd "$ROOT" && tar -cf - \
    --exclude='./.git' \
    --exclude='./scripts/.flag-cache' \
    --exclude='./__pycache__' \
    --exclude='./scripts/__pycache__' \
    --exclude='./*.zip' \
    --exclude='./.DS_Store' \
    . ) | ( cd "$STAGE/$NAME" && tar -xf - )

rm -f "$OUT"
( cd "$STAGE" && zip -qr "$OUT" "$NAME" )

echo "Built $OUT"
unzip -l "$OUT" | tail -1
