#!/usr/bin/env sh
# Lumen Blades: start the game server on Linux/macOS.
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js 18+ is required: https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm install --omit=dev
exec node server.js
