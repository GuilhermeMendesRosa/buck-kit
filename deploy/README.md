# Deploy

Como a API do buck-kit roda na VPS ([ADR 0015](../architecture/0015-deploy-e-backup.md)). O web roda na Vercel e não depende de nada daqui.

## Como funciona

```
navegador ─► <projeto>.vercel.app ─(rewrite /api/*)─► https://187-77-41-125.sslip.io
          ─► Caddy do Turma do Gatil (container) ─► 172.17.0.1:3000 (systemd buck-kit)
          ─► /var/lib/buck-kit/buck-kit.db
```

- **Web:** a integração Git da Vercel faz o deploy a cada push na `main` (Root Directory `web/`). O rewrite está em [`web/vercel.json`](../web/vercel.json).
- **API:** o workflow [`deploy-api`](../.github/workflows/deploy-api.yml) roda em push na `main` que mexe em `api/` ou `deploy/` (ou manualmente, em *Run workflow*). Ele roda clippy e testes, builda o binário release e manda pelo stdin de `ssh deploy@VPS`. A chave do CI só pode rodar `ci-deploy.sh`, que faz backup, troca o binário, reinicia e volta o anterior se `/api/health` não responder.
- **Proxy:** o bloco `187-77-41-125.sslip.io` fica no `deploy/Caddyfile` do repo `turma-do-gatil`. Mexer no compose de lá pode derrubar a API daqui.

## Na VPS

| Caminho | O quê | Dono |
| --- | --- | --- |
| `/opt/buck-kit/bin/api` | binário (e `api.prev`, o anterior) | `deploy` |
| `/opt/buck-kit/ci-deploy.sh`, `backup.sh` | cópias dos scripts desta pasta | `root` |
| `/etc/systemd/system/buck-kit.service` | cópia de `buck-kit.service` | `root` |
| `/var/lib/buck-kit/buck-kit.db` | banco SQLite (WAL) | `buck-kit`, 700 |
| `/var/backups/buck-kit/` | backups `buck-kit-<UTC>.db.gz` (14 dias) e `backup.log` | `buck-kit`, 700 |
| `/etc/sudoers.d/buck-kit` | `deploy` pode reiniciar o serviço e rodar o backup | `root` |
| `/etc/cron.d/buck-kit` | backup diário às 03:30 UTC | `root` |

Firewall (ufw): a porta 3000 só aceita conexões da rede Docker do TDG (`172.18.0.0/16`).

**Os scripts e a unit são copiados à mão.** Se `ci-deploy.sh`, `backup.sh` ou `buck-kit.service` mudarem aqui, reinstale com os comandos de "Instalar do zero" (passos 3 e 4).

Secrets do repositório no GitHub: `VPS_SSH_KEY` (parte privada da chave `buck-kit-ci`), `VPS_HOST` e `VPS_KNOWN_HOSTS`.

## Operações comuns

Rode do seu computador (aliases `tdg` e `tdg-root` do `~/.ssh/config`).

- **Status e logs:** `ssh tdg-root 'systemctl status buck-kit; journalctl -u buck-kit -n 100 --no-pager'`
- **Health:** `curl https://187-77-41-125.sslip.io/api/health`
- **Criar uma API key** (ADR 0014; a key aparece só no seu terminal, uma vez):
  ```sh
  ssh tdg-root 'sudo -u buck-kit env DATABASE_URL="sqlite:///var/lib/buck-kit/buck-kit.db?mode=rwc" /opt/buck-kit/bin/api create-api-key'
  ```
- **Conectar o MCP** (ADR 0018): crie uma key dedicada (comando acima) e use em `Authorization: Bearer <key>`.
  - claude.ai: Configurações → Conectores → Adicionar conector personalizado, URL `https://187-77-41-125.sslip.io/mcp` e, em Request headers, `Authorization: Bearer <key>`.
  - Claude Code: `claude mcp add --transport http buck-kit https://187-77-41-125.sslip.io/mcp --header "Authorization: Bearer <key>"`
- **Revogar todas as keys:** `ssh tdg-root "sqlite3 /var/lib/buck-kit/buck-kit.db 'DELETE FROM api_keys'"`
- **Backup manual:** `ssh tdg-root 'sudo -u buck-kit /opt/buck-kit/backup.sh'`
- **Restaurar um backup:**
  ```sh
  ssh tdg-root
  systemctl stop buck-kit
  sudo -u buck-kit /opt/buck-kit/backup.sh   # guarda o estado atual antes
  cd /var/lib/buck-kit && rm -f buck-kit.db-wal buck-kit.db-shm
  gunzip -c /var/backups/buck-kit/buck-kit-<UTC>.db.gz > buck-kit.db && chown buck-kit: buck-kit.db
  systemctl start buck-kit
  ```
- **Voltar o binário anterior:** `ssh tdg-root 'mv /opt/buck-kit/bin/api.prev /opt/buck-kit/bin/api && systemctl restart buck-kit'` (ou `git revert` na `main`, que faz outro deploy).

## Instalar do zero

Como `root` na VPS, com este repositório copiado para `/tmp/buck-kit` (ex.: `scp -r deploy tdg-root:/tmp/buck-kit`):

1. Pacotes e usuário:
   ```sh
   apt-get install -y sqlite3
   useradd --system --home-dir /var/lib/buck-kit --shell /usr/sbin/nologin buck-kit
   install -d -o deploy -g deploy -m 755 /opt/buck-kit/bin
   install -d -o buck-kit -g buck-kit -m 700 /var/backups/buck-kit
   ```
2. Firewall: `ufw allow from 172.18.0.0/16 to 172.17.0.1 port 3000 proto tcp comment buck-kit`
3. Scripts e unit:
   ```sh
   install -o root -g root -m 755 /tmp/buck-kit/ci-deploy.sh /tmp/buck-kit/backup.sh /opt/buck-kit/
   install -o root -g root -m 644 /tmp/buck-kit/buck-kit.service /etc/systemd/system/
   systemctl daemon-reload && systemctl enable buck-kit
   ```
4. sudoers e cron:
   ```sh
   cat > /etc/sudoers.d/buck-kit <<'SUDO'
   deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart buck-kit
   deploy ALL=(buck-kit) NOPASSWD: /opt/buck-kit/backup.sh
   SUDO
   chmod 440 /etc/sudoers.d/buck-kit && visudo -c
   echo '30 3 * * * buck-kit /opt/buck-kit/backup.sh >> /var/backups/buck-kit/backup.log 2>&1' > /etc/cron.d/buck-kit
   ```
5. Chave do CI: gere um par ed25519 fora da VPS, ponha a parte pública no `~deploy/.ssh/authorized_keys` com o prefixo `command="/opt/buck-kit/ci-deploy.sh",restrict ` e a parte privada no secret `VPS_SSH_KEY` (`gh secret set VPS_SSH_KEY < chave`). Apague a parte privada do disco.
6. Rode o workflow `deploy-api` (*Run workflow*) e crie a API key.

## Regras

- Nada de segredo neste repositório: a API key existe só no banco (como hash) e no navegador.
- Deploy, restauração e qualquer coisa que apague dado em produção precisam de OK explícito.
- Nunca rode `docker compose down -v` no TDG: apaga o banco de lá.
