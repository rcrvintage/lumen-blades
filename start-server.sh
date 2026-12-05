#!/usr/bin/env sh
# Lumen Blades: start the game server on Linux/macOS.
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js 18+ is required: https://nodejs.org"; exit 1; }
[ -f node_modules/three/build/three.module.js ] || npm install --omit=dev || exit 1
exec node server.js
