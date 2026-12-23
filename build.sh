#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "[StaticGEO] Building Chrome (.zip) and Firefox (.xpi) packages..."

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is required to build StaticGEO." >&2
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[StaticGEO] Installing dependencies..."
  npm install
fi

node scripts/build-all.mjs "$@"

echo "[StaticGEO] Build complete. Packages generated in dist/:"
ls -lh dist/staticgeo-chrome.zip dist/staticgeo-firefox.xpi 2>/dev/null || ls -lh dist/
