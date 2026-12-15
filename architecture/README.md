# Architecture Decision Records

Esta pasta registra as decisões de arquitetura do buck-kit no formato ADR (Architecture Decision Record). Cada arquivo é uma decisão, com o contexto em que foi tomada, as alternativas consideradas e as consequências.

O objetivo é que qualquer pessoa — ou agente de IA — entenda **por que** o projeto é como é, sem depender de histórico de conversa.

## Processo

1. Copie [`template.md`](template.md) para `NNNN-titulo-em-kebab-case.md` com o próximo número livre.
2. Preencha e abra com status `Proposto`.
3. Após revisão, mude para `Aceito` e atualize o índice abaixo.
4. Não edite ADRs aceitos (exceto correções de digitação). Para mudar uma decisão, crie um novo ADR e marque o antigo como `Substituído por NNNN`.

## Status possíveis

| Status | Significado |
| --- | --- |
| Proposto | Em discussão, ainda não vale como regra |
| Aceito | Decisão em vigor |
| Rejeitado | Considerado e descartado (mantido para registro) |
| Obsoleto | Não se aplica mais |
| Substituído por NNNN | Trocado por outro ADR |

## Índice

| # | Título | Status | Data |
| --- | --- | --- | --- |
| [0001](0001-registrar-decisoes-de-arquitetura.md) | Registrar decisões de arquitetura com ADRs | Aceito | 2026-12-04 |
| [0002](0002-web-app-pwa-com-react-e-vite.md) | Web app PWA com React, TypeScript e Vite, hospedado na Vercel | Aceito | 2026-12-04 |
| [0003](0003-backend-rust-com-sqlite-na-vps.md) | Backend em Rust com SQLite, numa VPS própria | Aceito | 2026-12-04 |
| [0004](0004-componentes-com-shadcn-ui.md) | Componentes com shadcn/ui e Tailwind | Aceito | 2026-12-04 |
| [0005](0005-contrato-openapi-com-tipos-gerados.md) | Contrato OpenAPI gerado do Rust, com o cliente TS gerado dele | Aceito | 2026-12-04 |
| [0006](0006-servidor-mcp-no-backend.md) | Servidor MCP no backend | Substituído por 0018 | 2026-12-04 |
| [0007](0007-dinheiro-em-centavos-inteiros.md) | Dinheiro em centavos inteiros | Aceito | 2026-12-04 |
| [0008](0008-gates-de-qualidade-deterministicos.md) | Gates de qualidade determinísticos no lugar da revisão linha a linha | Aceito | 2026-12-04 |
| [0009](0009-importacao-unica-do-notion.md) | Importação única do histórico do Notion | Aceito | 2026-12-04 |
| [0010](0010-bibliotecas-do-web-app.md) | Bibliotecas do web app | Proposto | 2026-12-03 |
| [0011](0011-meses-implicitos-e-series.md) | Meses implícitos, séries e meta de poupança herdada | Proposto | 2026-12-03 |
| [0012](0012-antecipacao-de-parcelas.md) | Antecipação de parcelas | Aceito | 2026-12-04 |
| [0013](0013-variaveis-liberadas-e-gasto-planejado.md) | Entradas variáveis liberadas e gasto planejado | Aceito | 2026-12-04 |
| [0014](0014-autenticacao-por-api-key.md) | Autenticação por API key | Aceito | 2026-12-04 |
| [0015](0015-deploy-e-backup.md) | Deploy e backup | Aceito | 2026-12-04 |
| [0016](0016-formato-da-importacao-do-notion.md) | Formato da importação do Notion | Proposto | 2026-12-04 |
| [0017](0017-graficos-com-shadcn-chart.md) | Gráficos com o chart do shadcn e a aba Análise | Proposto | 2026-12-04 |
| [0018](0018-mcp-com-tools-geradas-do-openapi.md) | MCP com tools geradas do OpenAPI, schema e query read-only | Proposto | 2026-12-04 |
| [0019](0019-tema-escuro.md) | Tema escuro com next-themes | Aceito | 2026-12-15 |
