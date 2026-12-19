#!/usr/bin/env bash
# Ship the AI trader to the VPS: pm2 process `plasticity-ai`, read-only decision feed on
# 127.0.0.1:8784, HTTPS via Caddy at plasticity-ai.187.127.137.136.sslip.io.
# Testnet key and model API key go over ssh stdin into the 0600 agents/.env.
#
#   scripts/ai-to-vps.sh            build, ship, (re)start
set -euo pipefail
cd "$(dirname "$0")/.."
VPS=${VPS:-root@187.127.137.136}
DIR=/opt/plasticity-agents
HOST=plasticity-ai.187.127.137.136.sslip.io
SSH=(ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 "$VPS")

(cd agents && npx --yes esbuild@0.24.0 src/ai.ts --bundle --platform=node --format=esm --target=node22 \
  --outfile=dist/ai.mjs --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);" --log-level=warning)

"${SSH[@]}" "mkdir -p $DIR/agents/dist $DIR/agents/runs"
scp -q -o BatchMode=yes agents/dist/ai.mjs "$VPS:$DIR/agents/dist/ai.mjs"
scp -q -o BatchMode=yes deployments.testnet.json "$VPS:$DIR/deployments.testnet.json"
# carry the decision history over the first time, so the feed starts with the trades made so far
for f in ai.jsonl ai-state.json; do
  [ -f "agents/runs/$f" ] && "${SSH[@]}" "test -f $DIR/agents/runs/$f" || { [ -f "agents/runs/$f" ] && scp -q -o BatchMode=yes "agents/runs/$f" "$VPS:$DIR/agents/runs/$f"; }
done
"${SSH[@]}" "umask 077; cat > $DIR/agents/.env" < agents/.env
"${SSH[@]}" "cat > $DIR/agents/start-ai.sh" <<'SH'
#!/bin/bash
cd /opt/plasticity-agents/agents
exec node --env-file=.env dist/ai.mjs
SH
"${SSH[@]}" bash -s <<SH
set -e
chmod +x $DIR/agents/start-ai.sh
if timeout 60 pm2 describe plasticity-ai >/dev/null 2>&1; then timeout 60 pm2 restart plasticity-ai --update-env >/dev/null;
else timeout 60 pm2 start $DIR/agents/start-ai.sh --name plasticity-ai --interpreter bash --restart-delay 10000 --max-restarts 1000 >/dev/null; fi
timeout 30 pm2 save >/dev/null
if ! grep -q "^$HOST" /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak.ai
  printf '\n$HOST {\n\treverse_proxy 127.0.0.1:8784\n}\n' >> /etc/caddy/Caddyfile
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy || { cp /etc/caddy/Caddyfile.bak.ai /etc/caddy/Caddyfile; echo "caddy invalid, restored"; exit 1; }
fi
sleep 8; curl -s 127.0.0.1:8784/status; echo
SH
