# 0018. MCP com tools geradas do OpenAPI, schema e query read-only

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** [0006](0006-servidor-mcp-no-backend.md)
- **Substituído por:** —

## Contexto

O [0006](0006-servidor-mcp-no-backend.md) decidiu um servidor MCP no backend com tools escritas à mão, espelhando a skill `gastos-notion`. O pedido mudou: o MCP precisa funcionar no claude.ai (não só no Claude Code), expor **todos** os endpoints da API, e expor endpoint novo **automaticamente**, sem mexer no MCP. Além disso, precisa de uma tool que explique o schema do banco e de uma tool de SQL livre, só leitura, para análises e projeções que as rotas não cobrem.

O [0014](0014-autenticacao-por-api-key.md) deixou a auth do MCP pendente, supondo que os conectores exigiam OAuth. O conector personalizado do claude.ai aceita "Request headers", então a API key já serve.

## Decisão

- **Transporte:** o binário da API serve um MCP remoto em `/mcp` com o **rmcp**, Streamable HTTP **stateless**, resposta JSON (sem session id, sem SSE). Sobrevive a restart de deploy e é testável com `oneshot`.
- **Auth:** a mesma API key do [0014](0014-autenticacao-por-api-key.md), em `Authorization: Bearer <key>`, atrás do mesmo middleware `require_api_key`. Isso fecha a pendência de auth do MCP do 0014. A checagem de `Host` do rmcp (contra DNS rebinding) fica desligada: quem protege o `/mcp` é a key.
- **Endpoints → tools:** as tools são geradas em runtime do OpenAPI de `http::router()`. Nome = `operationId`, descrição = doc comment do handler, input = params de path/query + `body` do request, num JSON Schema autocontido (`$defs`). O `tools/call` monta um request HTTP interno e chama o próprio router do axum (`oneshot`): validação, domínio e erros idênticos à API. Status ≥ 400 vira `isError: true`. `GET /api/health` (rota pública) não vira tool.
- **Schema:** `GET /api/schema` devolve o schema vivo (`sqlite_master`, `pragma_table_info`, `pragma_foreign_key_list`) e o texto de `api/src/schema.md`, que explica cada tabela, coluna e as regras de domínio. Um teste garante que toda tabela e coluna aparece no texto. `api_keys` e `_sqlx_migrations` ficam de fora.
- **Query:** `POST /api/query` roda SQL livre numa conexão aberta com `SqliteConnectOptions::read_only(true)` (derivada das opções do pool). Resposta `{columns, rows, truncated}`, até 500 linhas, valores nativos (BLOB em hex). Erro do SQLite vira 422 com a mensagem.
- As duas rotas ficam em `http::router()` e viram tools pelo mesmo mecanismo; o módulo `mcp` é 100% genérico.
- **URL do conector:** direto na VPS, `https://187-77-41-125.sslip.io/mcp` (o Caddy já manda o host para a API), sem rewrite da Vercel.

## Alternativas consideradas

- **Tools escritas à mão (`#[tool]` por endpoint, como no 0006)** — endpoint novo exigiria mexer no MCP, e a regra de validação ficaria duplicada.
- **OAuth 2.1** — o claude.ai aceita header no conector personalizado; OAuth seria código de auth novo sem ganho para um app de uma pessoa.
- **Key na URL** — vaza em log e histórico.
- **`PRAGMA query_only` ou parser de SQL para o read-only** — dá para desfazer por SQL (PRAGMA, ATTACH, multi-statement). `SQLITE_OPEN_READONLY` não dá.
- **Transporte stateful com sessão** — perde a sessão a cada deploy e complica o teste.
- **Rewrite `/mcp` na Vercel** — streaming pelo rewrite é mais um ponto de falha.

## Consequências

- Toda rota nova em `http::router()` vira tool sozinha; o doc comment do handler é a descrição que o Claude lê.
- Migration nova exige atualizar `api/src/schema.md` (o teste de cobertura quebra).
- O `query` lê tudo, inclusive `api_keys` (só hashes SHA-256 de keys de 256 bits). Bloquear exigiria um authorizer com `unsafe`.
- Sem timeout de statement: uma CTE recursiva infinita trava a requisição. Risco aceito.
- Os testes do `query` usam banco em arquivo: a conexão read-only não enxerga o `:memory:` do pool.
