# buck-kit

App pessoal de finanças: lançar gastos, acompanhar o limite do mês e o ritmo semanal, controlar
parcelas, orçamento e caixinhas. Substitui a planilha de gastos no Notion (o histórico desde
Agosto/24 é importado uma vez).

Fase atual: **setup**. Ainda não há código; a stack e as regras estão nos ADRs.

## Stack

| Parte | Escolha | ADR |
|---|---|---|
| Web app | React + TypeScript + Vite, PWA instalável no celular, hospedado na Vercel | [0002](architecture/0002-web-app-pwa-com-react-e-vite.md) |
| Componentes | shadcn/ui + Tailwind | [0004](architecture/0004-componentes-com-shadcn-ui.md) |
| Backend | Rust (axum) + SQLite, numa VPS própria | [0003](architecture/0003-backend-rust-com-sqlite-na-vps.md) |
| Contrato | OpenAPI gerado do Rust, cliente TS gerado dele | [0005](architecture/0005-contrato-openapi-com-tipos-gerados.md) |
| IA | Servidor MCP no backend, para o Claude ler e lançar gastos | [0006](architecture/0006-servidor-mcp-no-backend.md) |
| Qualidade | Gates determinísticos: cobertura, CRAP, mutação e duplicação | [0008](architecture/0008-gates-de-qualidade-deterministicos.md) |
| Dados | Importação única do histórico do Notion | [0009](architecture/0009-importacao-unica-do-notion.md) |

## Estrutura

```
api/            backend Rust (a criar)
web/            web app React (a criar)
architecture/   ADRs: as regras do projeto
```

Para agentes de IA (e humanos): comece pelo [AGENTS.md](AGENTS.md).
