# 0015. Deploy e backup

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O [0002](0002-web-app-pwa-com-react-e-vite.md) põe o web na Vercel com rewrite de `/api/*` para a VPS, e o [0003](0003-backend-rust-com-sqlite-na-vps.md) põe o binário Rust na VPS com systemd atrás de um proxy com TLS, deixando o detalhe de deploy e de backup para um ADR próprio. A VPS é a mesma do projeto Turma do Gatil (Hostinger, Debian 13), onde um Caddy em container já ocupa as portas 80 e 443. Não há domínio próprio para o buck-kit.

## Decisão

- **Web:** projeto na Vercel com Root Directory `web/`, integração Git e deploy de produção a cada push na `main`. O `web/vercel.json` faz o rewrite de `/api/*` para a VPS. O build não precisa de Rust: `openapi.json` e `schema.d.ts` são versionados.
- **Host da API:** `187-77-41-125.sslip.io`, um nome gratuito que resolve para o IP da VPS e permite TLS automático. Só o rewrite da Vercel usa esse nome; o app é aberto pelo domínio `*.vercel.app`.
- **Proxy:** o Caddy do Turma do Gatil ganha um bloco para esse host e faz `reverse_proxy` para `host.docker.internal:3000`.
- **Serviço:** unit systemd `buck-kit` (`deploy/buck-kit.service`), usuário de sistema `buck-kit`, binário em `/opt/buck-kit/bin/api`, banco em `/var/lib/buck-kit/buck-kit.db`. A API escuta em `172.17.0.1:3000` (interface `docker0`, via `BIND_ADDR`): o Caddy alcança, a internet não.
- **CI:** o workflow `deploy-api` roda clippy e testes, builda o binário release no `ubuntu-24.04` e manda o binário pelo stdin de um `ssh` com uma chave restrita a um único comando (`command="/opt/buck-kit/ci-deploy.sh",restrict`). O script faz backup, troca o binário de forma atômica, reinicia o serviço e volta o binário anterior se `/api/health` não responder em 60 s.
- **Backup:** `sqlite3 .backup` comprimido em `/var/backups/buck-kit`, antes de cada deploy e todo dia às 03:30 UTC, guardando 14 dias.

## Alternativas consideradas

- **Container Docker no compose do Turma do Gatil** — mistura os dois projetos num mesmo compose e contraria o systemd do 0003.
- **Rewrite para o IP em HTTP puro** — a API key passaria em claro entre a Vercel e a VPS.
- **Certificado de IP do Let's Encrypt** — recente, válido por 6 dias e com suporte novo no Caddy.
- **Subdomínio do turmadogatil.app.br** — funciona, mas amarra o buck-kit ao domínio de outro projeto.
- **Clonar o repo na VPS e buildar lá** — exige toolchain Rust e deploy key na VPS; buildar no CI deixa a VPS só com o binário.

## Consequências

- O buck-kit depende do Caddy do Turma do Gatil: mexer no compose de lá pode derrubar a API daqui.
- Depende do sslip.io para resolver o nome. Trocar por um domínio próprio é mudar o `vercel.json` e o bloco do Caddy.
- `ci-deploy.sh`, `backup.sh` e a unit são instalados à mão na VPS; se mudarem no repo, precisam ser reinstalados (ver [`deploy/README.md`](../deploy/README.md)).
- O backup fica na mesma VPS. Uma cópia fora dela fica para depois.
