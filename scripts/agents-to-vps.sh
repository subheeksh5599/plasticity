#!/usr/bin/env bash
# Ship the trading agents and keeper to the VPS and run them under pm2, so the market keeps
# running when the laptop sleeps. Testnet keys only; they go over ssh stdin into a 0600 file.
#
#   scripts/agents-to-vps.sh            build, ship, (re)start
set -euo pipefail
cd "$(dirname "$0")/.."
VPS=${VPS:-root@187.127.137.136}
DIR=/opt/plasticity-agents
SSH=(ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 "$VPS")

(cd agents && npx --yes esbuild@0.24.0 src/run.ts --bundle --platform=node --format=esm --target=node22 \
  --outfile=dist/run.mjs --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);" --log-level=warning)

"${SSH[@]}" "mkdir -p $DIR/agents/dist $DIR/agents/runs"
scp -q -o BatchMode=yes agents/dist/run.mjs "$VPS:$DIR/agents/dist/run.mjs.new"
scp -q -o BatchMode=yes deployments.testnet.json "$VPS:$DIR/deployments.testnet.json"
"${SSH[@]}" "umask 077; cat > $DIR/agents/.env" < agents/.env
"${SSH[@]}" "cat > $DIR/agents/start.sh" <<'EOF'
#!/bin/bash
cd /opt/plasticity-agents/agents
exec node --env-file=.env dist/run.mjs
EOF
"${SSH[@]}" "set -e; cd $DIR/agents; mv dist/run.mjs.new dist/run.mjs; chmod +x start.sh;
  if timeout 120 pm2 describe plasticity-agents >/dev/null 2>&1; then timeout 120 pm2 restart plasticity-agents --update-env;
  else timeout 120 pm2 start start.sh --name plasticity-agents --interpreter bash --restart-delay 5000 --max-restarts 1000; fi
  timeout 60 pm2 save >/dev/null; sleep 20; timeout 60 pm2 logs plasticity-agents --lines 8 --nostream | tail -8"
