#!/usr/bin/env sh
# AgentRoom local start script (macOS / Linux).
# Installs dependencies if needed, builds the app, then runs "npm start".
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js and npm are required. Install Node.js 20.19+ or 22.12+ from https://nodejs.org and try again."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies (npm install)..."
  npm install
fi

echo "Building AgentRoom (npm run build)..."
npm run build

echo "Starting AgentRoom... Open http://localhost:3000 in your browser (or the port set in PORT)."
if [ -f .env ]; then
  # npm start does not read .env by itself; load it here when present (optional SMTP settings).
  exec node --env-file=.env .output/server/index.mjs
fi
exec npm start
