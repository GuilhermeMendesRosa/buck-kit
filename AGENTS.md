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

Ainda não há código. Quando `api/` e `web/` existirem, os comandos de build, teste e gates entram aqui.

## Mantendo este arquivo

Se você (agente ou humano) descobrir algo que outro agente precisaria saber para trabalhar bem aqui — um comando, uma armadilha, uma convenção — atualize este arquivo no mesmo commit.
