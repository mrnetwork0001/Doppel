#!/usr/bin/env bash
set -euo pipefail

# Doppel: bootstrap inside a Fly Sprite.
# Run from the repo root inside the Sprite:  npm run sprite:setup
# Docs: https://docs.fly.io/sprites/concepts/services  https://docs.fly.io/sprites/concepts/checkpoints

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
GATEWAY_URL="${SPRITES_GATEWAY_URL:-https://api.sprites.dev/v1/gateway}"
TOKEN_FILE="${HOME}/.config/doppel/admin-token"

echo "== Doppel Sprite setup =="

if ! command -v sprite-env >/dev/null 2>&1; then
  echo "sprite-env not found: this is not a Fly Sprite. Locally, just run: npm start"
  exit 1
fi

# 1. Stronger isolation: bubblewrap (no network, read-only root, hidden home).
if ! command -v bwrap >/dev/null 2>&1; then
  echo "[+] Installing bubblewrap..."
  (sudo apt-get update -qq && sudo apt-get install -y -qq bubblewrap) || echo "[!] Could not install bubblewrap; Doppel will fall back to unshare or report no isolation."
fi

# 2. Admin token for custom scripts, stored 0600 in $HOME (hidden from payloads), not in the service definition.
if [ ! -s "$TOKEN_FILE" ]; then
  mkdir -p "$(dirname "$TOKEN_FILE")"
  umask 077
  head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$TOKEN_FILE"
  echo "[+] Admin token written to $TOKEN_FILE (cat it to use custom scripts in the console)"
fi

# 3. Register Doppel as a Sprite service on the URL port, so it auto-starts on requests and after restores.
if sprite-env services get doppel >/dev/null 2>&1; then
  echo "[=] Service 'doppel' already registered; restarting"
  sprite-env services restart doppel || true
else
  echo "[+] Registering service 'doppel' on port 8080"
  sprite-env services create doppel \
    --cmd "$(command -v node)" \
    --args "$APP_DIR/src/server.js" \
    --dir "$APP_DIR" \
    --env "PORT=8080,HOST=0.0.0.0" \
    --http-port 8080 \
    --no-stream
fi

# 4. Whole-machine baseline checkpoint (restore with: sprite-env checkpoints restore vN; restarts the Sprite).
echo "[+] Creating baseline checkpoint"
sprite-env checkpoints create --comment "doppel-clean-baseline" || echo "[!] checkpoint failed"

# 5. Connector discovery: copy "<provider>/<connection_id>" into DOPPEL_GW_<NAME> to route through the gateway.
echo "[+] Connectors visible to this Sprite:"
curl -s "$GATEWAY_URL/list" || echo "[!] gateway list unavailable"
echo

# 6. Zero-secret check of this shell.
if env | grep -qE '^(OPENAI_API_KEY|ANTHROPIC_API_KEY|PINECONE_API_KEY|BOX_ACCESS_TOKEN|APIFY_TOKEN|SLACK_WEBHOOK_URL)='; then
  echo "[!] Raw API keys found in this environment. Move them to Sprites Connectors and use DOPPEL_GW_* instead."
else
  echo "[ok] No raw provider keys in the Sprite environment."
fi

echo "Next: sprite url update --auth public   (from your laptop) and open the Sprite URL."
