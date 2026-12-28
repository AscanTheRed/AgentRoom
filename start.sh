#!/usr/bin/env sh
# AgentRoom local start script (macOS / Linux).
# Installs dependencies if needed, builds the app, then runs "npm start".
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js and npm are required. Install Node.js 20.19+ or 22.12+ from https://nodejs.org and try again."
  exit 1
fi

# Check GitHub for a newer version and offer to update (skipped when AGENTROOM_SKIP_UPDATE=1).
set +e
node scripts/check-update.mjs
UPDATE_EXIT=$?
set -e
if [ "$UPDATE_EXIT" -eq 42 ]; then
  # The update changed start.sh itself: restart with the updated script, without checking again.
  AGENTROOM_SKIP_UPDATE=1 exec "$0" "$@"
fi
if [ "$UPDATE_EXIT" -ne 0 ]; then
  exit "$UPDATE_EXIT"
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies (npm install)..."
  npm install
fi

echo "Building AgentRoom (npm run build)..."
npm run build

echo "Starting AgentRoom... Open http://127.0.0.1:3000 in your browser (or the port set in PORT)."
if [ -f .env ]; then
  # npm start does not read .env by itself; load it here when present (optional SMTP settings).
  exec node --env-file=.env scripts/start-server.mjs
fi
exec npm start
