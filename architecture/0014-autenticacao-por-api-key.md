# 0014. Autenticação por API key

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O [0003](0003-backend-rust-com-sqlite-na-vps.md) e o [0006](0006-servidor-mcp-no-backend.md) exigem autenticação antes do primeiro deploy: a API guarda dados financeiros reais e vai ficar acessível pela internet (pelo rewrite da Vercel do [0002](0002-web-app-pwa-com-react-e-vite.md) e pelo próprio host da VPS). O app é de uma pessoa só, então não há cadastro, login nem papéis. O MCP vai precisar de OAuth, mas o MCP ainda não existe.

## Decisão

- **Uma API key fixa, guardada no banco.** Tabela `api_keys` com o **hash SHA-256** da key (nunca a key em claro), via crate `sha2`. Pode haver mais de uma key; apagar a linha revoga a key.
- **A key nasce no servidor:** `api create-api-key` gera 32 bytes aleatórios (`randomblob(32)` do SQLite, em hexadecimal), grava o hash e imprime a key uma única vez.
- **Header:** `Authorization: Bearer <key>` em todo `/api/*`. Sem header ou com key desconhecida, a API responde `401`. A única rota aberta é `GET /api/health`, usada pelo deploy.
- **No web:** sem key salva, o app mostra uma tela que pede a key e a guarda no `localStorage`; um `401` apaga a key e volta para essa tela.
- **MCP:** a OAuth exigida pelos conectores fica para um ADR próprio, quando o `/mcp` for implementado. Até lá o `/mcp` não existe e não é exposto.

## Alternativas consideradas

- **Login com usuário e senha e cookie de sessão** — mais código (hash de senha, sessão, expiração) para um app de uma pessoa, sem ganho real sobre uma key longa e aleatória.
- **Basic Auth no Caddy** — protege, mas fica fora do binário e do contrato, e não serve de base para o MCP.
- **Key em variável de ambiente** — funciona, mas trocar a key exige reiniciar o serviço; no banco, criar e revogar é uma linha.
- **Key em claro no banco** — um vazamento do backup entregaria a key. Com hash, o backup não autentica ninguém.

## Consequências

- Todo teste HTTP precisa criar uma key e mandar o header.
- Quem tiver acesso ao navegador desbloqueado tem a key (`localStorage`). Para um app pessoal, aceito.
- A key precisa ser criada na VPS depois do primeiro deploy (ver [`deploy/README.md`](../deploy/README.md)).
