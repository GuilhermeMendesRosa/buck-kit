#!/usr/bin/env bash
# Backup do SQLite (ADR 0015). Roda como o usuário buck-kit: antes de cada deploy
# (ci-deploy.sh) e todo dia às 03:30 UTC (/etc/cron.d/buck-kit). Guarda 14 dias.
set -euo pipefail
umask 077
cd /  # sudo -u buck-kit herda um cwd que ele não lê (/root, /home/deploy) e o find falha
db=/var/lib/buck-kit/buck-kit.db
dir=/var/backups/buck-kit

if [ ! -f "$db" ]; then
  echo "backup: ainda não há banco, nada a fazer"
  exit 0
fi
out="$dir/buck-kit-$(date -u +%Y%m%dT%H%M%SZ).db"
sqlite3 "$db" ".backup '$out'"
gzip "$out"
find "$dir" -name 'buck-kit-*.db.gz' -mtime +14 -delete
echo "backup: $out.gz"
