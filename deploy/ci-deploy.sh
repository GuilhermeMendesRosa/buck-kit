#!/usr/bin/env bash
# Forced command da chave buck-kit-ci (GitHub Actions, ADR 0015). Ignora o comando
# pedido pelo cliente ($SSH_ORIGINAL_COMMAND). Recebe o binário novo pelo stdin,
# faz backup, troca o binário e reinicia; se o health não responder, volta o anterior.
set -euo pipefail
bin=/opt/buck-kit/bin
health=https://187-77-41-125.sslip.io/api/health

healthy() {
  for _ in $(seq 30); do
    if curl -fsS -m 5 "$health" | grep -q '"status":"ok"'; then
      return 0
    fi
    sleep 2
  done
  return 1
}

cat > "$bin/api.new"
if [ "$(head -c 4 "$bin/api.new" | od -An -c | tr -d ' ')" != '177ELF' ]; then
  echo "❌ o stdin não é um binário ELF"
  rm -f "$bin/api.new"
  exit 1
fi
chmod 755 "$bin/api.new"

sudo -u buck-kit /opt/buck-kit/backup.sh
if [ -f "$bin/api" ]; then
  cp -p "$bin/api" "$bin/api.prev"
fi
mv -f "$bin/api.new" "$bin/api"
sudo systemctl restart buck-kit

if healthy; then
  echo "✅ deploy ok"
  exit 0
fi
echo "❌ a API não respondeu em 60s. Últimas linhas:"
journalctl -u buck-kit -n 80 --no-pager || true
if [ -f "$bin/api.prev" ]; then
  mv -f "$bin/api.prev" "$bin/api"
  sudo systemctl restart buck-kit
  echo "↩️  voltei o binário anterior"
fi
exit 1
