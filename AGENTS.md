# AGENTS.md

Instruções para agentes de IA (Claude Code, Codex, Cursor, Copilot, etc.) que trabalham neste repositório. Humanos também devem seguir.

## O projeto

**buck-kit** é um app pessoal de finanças: web app instalável no celular (PWA) com backend próprio, pensado desde o início para ser operado também pelo Claude via MCP. Veja o [README](README.md) para a visão geral.

Fase atual: **setup**. Stack: React + TypeScript + Vite + shadcn/ui na Vercel; Rust + SQLite na VPS ([ADRs 0002 a 0006](architecture/README.md)).

## Antes de começar qualquer tarefa

1. Leia [`architecture/README.md`](architecture/README.md) e os ADRs com status `Aceito`. Eles são as regras do projeto.
2. Não contradiga um ADR aceito. Se a tarefa exigir isso, pare e proponha um novo ADR que o substitua.
3. Se algo não estiver decidido (dependência, estrutura de pastas, regra de domínio), **não decida sozinho em silêncio**: proponha um ADR com status `Proposto` e pergunte.

## Decisões de arquitetura (ADRs)

Toda decisão difícil de reverter ou que afete a estrutura do projeto vira um ADR em `architecture/`: dependência nova, organização de módulos, formato do banco, contrato da API, integração com terceiros, deploy.

1. Copie [`architecture/template.md`](architecture/template.md) para `architecture/NNNN-titulo-em-kebab-case.md`, com o próximo número livre (4 dígitos).
2. Preencha contexto, decisão, alternativas e consequências.
3. Adicione uma linha no índice de [`architecture/README.md`](architecture/README.md).
4. ADRs são imutáveis depois de aceitos. Para mudar, crie um novo e marque o antigo como `Substituído por NNNN`.

## Convenções

- **Idioma:** documentação em português (pt-BR). Código, identificadores, nomes de arquivo de código e mensagens de commit em inglês.
- **Commits:** pequenos e focados, em [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- **Branch única:** projeto de uma pessoa só. Todo trabalho vai direto na `main`. Não crie branches, worktrees nem pull requests.
- **Mudanças mínimas:** faça só o que a tarefa pede. Sem refactors oportunistas, sem arquivos extras.
- **Sem segredos no repositório:** nada de chaves, tokens, senhas ou o arquivo do banco em código ou docs. Dados financeiros reais (inclusive o export do Notion) nunca entram no git.
- **Dinheiro:** sempre inteiro em centavos (`i64` no Rust, `number` inteiro no TS). Nada de `f64`/`float` para valor ([ADR 0007](architecture/0007-dinheiro-em-centavos-inteiros.md)).
- **Contrato:** o OpenAPI sai do Rust; o cliente TS é gerado. Não escreva tipo de resposta da API à mão no `web/` ([ADR 0005](architecture/0005-contrato-openapi-com-tipos-gerados.md)).
- **UI:** componentes do shadcn/ui em `web/src/components/ui/`. Antes de criar componente novo, veja se o registry do shadcn já tem ([ADR 0004](architecture/0004-componentes-com-shadcn-ui.md)).
- **Qualidade:** o código não é revisado linha a linha; ele passa pelos gates do [ADR 0008](architecture/0008-gates-de-qualidade-deterministicos.md). Nunca apague teste, assertiva ou mutante para passar num gate.

## Comandos

Requisitos: Rust (rustup), Node 22 e npm. A API escuta em `127.0.0.1:3000`; o Vite faz proxy de `/api` para ela.

- **Rodar local:** `cd api && cargo run` (cria `api/buck-kit.db`; outro caminho via `DATABASE_URL`) e, em outro terminal, `cd web && npm run dev`.
- **API:** `cd api && cargo test` · um arquivo: `cargo test --test http` · lint: `cargo clippy --all-targets -- -D warnings`.
- **Web:** `cd web && npm test -- --run` · um arquivo: `npx vitest run src/App.test.tsx` · tipos: `npx tsc -b --noEmit` · build: `npm run build`.
- **Contrato (ADR 0005):** mudou a API, rode `cd api && cargo run --bin openapi > openapi.json` e `cd web && npm run gen:api`. O teste `openapi_json_is_up_to_date` falha se o `openapi.json` estiver velho.

- **Deploy ([ADR 0015](architecture/0015-deploy-e-backup.md)):** push na `main` faz tudo. A Vercel builda o `web/` (projeto `buck-kit`, Root Directory `web`); o workflow `deploy-api` builda e troca o binário na VPS quando `api/` ou `deploy/` mudam. Operação da VPS (logs, API key, backup, rollback) está em [`deploy/README.md`](deploy/README.md).

Armadilhas:

- Toda rota `/api/*` exige `Authorization: Bearer <key>`, menos `/api/health` ([ADR 0014](architecture/0014-autenticacao-por-api-key.md)). Nos testes da API, use o helper `authed(pool)`.
- Rota nova em `http::router()` vira tool do MCP sozinha ([ADR 0018](architecture/0018-mcp-com-tools-geradas-do-openapi.md)): o doc comment do handler é a descrição que o Claude lê. Escreva pensando nele.
- Migration nova exige atualizar `api/src/schema.md` (o significado de cada tabela e coluna); o teste `schema_guide_covers_every_table_and_column` quebra se faltar.
- Testes do `/api/query` usam banco em arquivo (`file_app()`): a conexão read-only não enxerga o `:memory:` do pool.
- Scripts e unit em `deploy/` são copiados à mão para a VPS: o CI só troca o binário.

- O `web/` usa TypeScript 5.9, não o 7 do template do Vite: o `openapi-typescript` depende da API JS do TypeScript 5.
- O sqlx 0.9 só aceita SQL em string estática (`&'static str`); nada de `format!` em query.
- Os testes do web não usam `globals` do Vitest: chame `cleanup()` no `afterEach`.

### Gates (ADR 0008)

Ferramentas fora do repo, em `~/code/tools/` (cada uma cria o próprio `.venv` na primeira execução; rode da raiz do projeto, as métricas vão para `.metrics/`):

| Ferramenta | Commit fixado |
| --- | --- |
| `unclebob/crapper` | `fdd0c01387e4211c74b23c2cdd11c06d90883838` |
| `unclebob/mutator` | `264dc965fa79b60942018143e7e323b517635a69` |
| `unclebob/dryer` | `ad371d460854b937039410d2c3889a4da94a753a` |

- CRAP: `~/code/tools/crapper/crapper --changed --threshold 12`
- Mutação: `~/code/tools/mutator/mutator --changed`
- Duplicação: `~/code/tools/dryer/dryer --changed`
- Cobertura: `cd api && cargo llvm-cov --lcov --output-path ../.metrics/api.lcov` e `diff-cover .metrics/api.lcov --compare-branch=origin/main --fail-under=90`. `diff-cover` foi instalado com `pip install --user` (fica em `~/Library/Python/3.12/bin`). Sem commit, use `--compare-branch=HEAD --include-untracked`.
- Mutação no `web/`: o worker do mutator usa symlinks, e o Vite resolve o caminho real e não acha os testes. Rode com `--test-command "cd web && npx vitest run --config <arquivo fora do repo>"`, num config que use `root: process.cwd()`, o alias `@` para `process.cwd()/src` e `resolve.preserveSymlinks: true`. Mutar um arquivo por vez: `--changed` também pega `api/tests/`.
- crapper e mutator criam `target/` (e às vezes `node_modules/` vazio) na raiz do repo: apague depois de rodar.

## Mantendo este arquivo

Se você (agente ou humano) descobrir algo que outro agente precisaria saber para trabalhar bem aqui — um comando, uma armadilha, uma convenção — atualize este arquivo no mesmo commit.
