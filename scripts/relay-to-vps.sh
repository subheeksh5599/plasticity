#!/usr/bin/env bash
# Ship the fee-sponsor relay to the VPS: pm2 process on 127.0.0.1:8798, HTTPS via Caddy at
# plasticity-relay.187.127.137.136.sslip.io. Testnet keys only; they go over ssh stdin into a 0600 file.
#
#   scripts/relay-to-vps.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
VPS=${VPS:-root@187.127.137.136}
DIR=/opt/plasticity-relay
HOST=plasticity-relay.187.127.137.136.sslip.io
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 "$VPS")

stellar keys address plas-relay >/dev/null 2>&1 || stellar keys generate plas-relay --network testnet --fund >/dev/null
SPONSOR=$(stellar keys address plas-relay)
curl -s "https://friendbot.stellar.org/?addr=$SPONSOR" >/dev/null || true

(cd relay && npm run build --silent >/dev/null)
"${SSH[@]}" "mkdir -p $DIR/dist"
scp -q -o BatchMode=yes relay/dist/relay.mjs "$VPS:$DIR/dist/relay.mjs"
{ echo "SPONSOR_SECRET=$(stellar keys show plas-relay)"; echo "ISSUER_SECRET=$(stellar keys show plas-issuer)"; echo "PORT=8798"; echo "RELAY_FAUCET_PER_IP=15"; } \
  | "${SSH[@]}" "umask 077; cat > $DIR/.env"
"${SSH[@]}" "cat > $DIR/start.sh" <<'EOF'
#!/bin/bash
cd /opt/plasticity-relay
exec node --env-file=.env dist/relay.mjs
EOF
"${SSH[@]}" bash -s <<EOF
set -e
chmod +x $DIR/start.sh
if timeout 60 pm2 describe plasticity-relay >/dev/null 2>&1; then timeout 60 pm2 restart plasticity-relay --update-env >/dev/null;
else timeout 60 pm2 start $DIR/start.sh --name plasticity-relay --interpreter bash --restart-delay 3000 >/dev/null; fi
timeout 30 pm2 save >/dev/null
if ! grep -q "^$HOST" /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak.relay
  printf '\n$HOST {\n\treverse_proxy 127.0.0.1:8798\n}\n' >> /etc/caddy/Caddyfile
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy || { cp /etc/caddy/Caddyfile.bak.relay /etc/caddy/Caddyfile; echo "caddy invalid, restored"; exit 1; }
fi
sleep 3; curl -s 127.0.0.1:8798/health
EOF
echo; echo "sponsor $SPONSOR"
