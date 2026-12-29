<p align="center"><img src="assets/AppIcon.png" width="160" alt="Ícone do buck-kit"></p>

<h1 align="center">BuckKit</h1>

<p align="center">Finanças pessoais no celular e no computador: lance os gastos, veja quanto ainda dá pra gastar no mês e deixe o Claude cuidar do resto via MCP.</p>

<p align="center">
  <a href="https://github.com/GuilhermeMendesRosa/buck-kit/actions/workflows/deploy-api.yml"><img src="https://github.com/GuilhermeMendesRosa/buck-kit/actions/workflows/deploy-api.yml/badge.svg" alt="Deploy da API"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/GuilhermeMendesRosa/buck-kit" alt="Licença MIT"></a>
  <img src="https://img.shields.io/badge/Rust-axum%20%2B%20SQLite-black?logo=rust" alt="Rust, axum e SQLite">
  <img src="https://img.shields.io/badge/React-19-black?logo=react" alt="React 19">
</p>

> **Status:** em uso pessoal. É um app de uma pessoa só, sem cadastro: cada instalação tem o próprio banco e a própria chave de acesso.

<table>
  <tr>
    <td width="77%"><img src="assets/screenshot-desktop.png" alt="Mês no computador, com o valor que ainda dá pra gastar, a conta do mês e os gastos agrupados por tipo"></td>
    <td width="23%"><img src="assets/screenshot-mobile.png" alt="Balanço no celular, com o valor que ainda dá pra gastar, as entradas e a meta de poupança"></td>
  </tr>
  <tr>
    <td align="center">Mês no computador</td>
    <td align="center">Balanço no celular</td>
  </tr>
</table>

<p align="center"><sub>Capturas com dados fictícios.</sub></p>

## Recursos

- **Quanto ainda dá pra gastar:** o limite do mês sai das entradas menos a meta de poupança, e a régua compara o gasto com o quanto do mês já passou.
- **Quatro tipos de gasto:** recorrente, parcelado, pontual e estimativa. Séries e parcelas aparecem sozinhas nos meses seguintes.
- **Antecipação de parcelas**, com o desconto obtido.
- **Entradas variáveis e gastos planejados:** você decide quanto do 13º vai para o limite, e uma compra já planejada não estoura o mês.
- **Análise:** gasto por categoria, comparação entre meses, evolução do gasto e poupança contra a meta.
- **Claude via MCP:** toda rota autenticada da API vira uma tool, e há uma consulta SQL só de leitura para análises livres.
- Tema claro/escuro e layout próprio para celular e computador.

## Uso

1. Abra o app e informe a API key. Ela fica salva no navegador.
2. No celular, use **Adicionar à Tela de Início** para abrir como app.
3. Cadastre o salário e a meta de poupança em **Balanço**. O limite aparece na hora.
4. Lance os gastos no botão **+**.

Para criar uma API key na VPS e conectar o MCP ao claude.ai ou ao Claude Code, veja [`deploy/README.md`](deploy/README.md).

## Desenvolvimento

Requer **Rust** (rustup), **Node 22** e npm.

```sh
git clone https://github.com/GuilhermeMendesRosa/buck-kit.git
cd buck-kit/api
cargo run -- create-api-key   # cria o banco local e mostra a key uma única vez
cargo run                     # API em 127.0.0.1:3000
```

Em outro terminal, a partir da raiz do repositório:

```sh
cd web
npm install
npm run dev                   # abre o app e repassa /api para a API local
```

Testes, contrato, gates de qualidade e armadilhas: seção "Comandos" do [`AGENTS.md`](AGENTS.md).

### Stack

| Parte | Escolha | ADR |
| --- | --- | --- |
| Web app | React + TypeScript + Vite, na Vercel | [0002](architecture/0002-web-app-pwa-com-react-e-vite.md) |
| Componentes | shadcn/ui + Tailwind | [0004](architecture/0004-componentes-com-shadcn-ui.md) |
| Backend | Rust (axum) + SQLite, numa VPS própria | [0003](architecture/0003-backend-rust-com-sqlite-na-vps.md) |
| Contrato | OpenAPI gerado do Rust, cliente TS gerado dele | [0005](architecture/0005-contrato-openapi-com-tipos-gerados.md) |
| IA | Servidor MCP com tools geradas do OpenAPI | [0018](architecture/0018-mcp-com-tools-geradas-do-openapi.md) |
| Qualidade | Gates determinísticos: cobertura, CRAP, mutação e duplicação | [0008](architecture/0008-gates-de-qualidade-deterministicos.md) |

### Deploy

Um push na `main` publica tudo: a Vercel builda o `web/`, e o workflow [`deploy-api.yml`](.github/workflows/deploy-api.yml) testa e troca o binário na VPS quando `api/` ou `deploy/` mudam. Operação, backup e rollback estão em [`deploy/README.md`](deploy/README.md).

## Estrutura do repositório

```
.
├── README.md          # Visão geral do projeto (este arquivo)
├── AGENTS.md          # Instruções para agentes de IA (Claude Code, Codex, Cursor, etc.)
├── CLAUDE.md          # Aponta para AGENTS.md
├── LICENSE            # MIT
├── assets/            # Ícone do app (AppIcon.png) e capturas de tela do README
├── api/               # Backend Rust: API HTTP e servidor MCP
│   ├── src/
│   ├── migrations/    # Schema do SQLite
│   ├── tests/
│   └── openapi.json   # Contrato gerado do Rust (ADR 0005)
├── web/               # Web app (React + Vite)
├── deploy/            # Scripts, unit do systemd e guia de operação da VPS
├── .github/           # Workflow de deploy da API
└── architecture/      # Architecture Decision Records (ADRs)
    ├── README.md      # Índice e processo dos ADRs
    ├── template.md    # Modelo para novos ADRs
    └── NNNN-*.md      # Uma decisão por arquivo
```

## Desenvolvimento com IA

Este repositório é **AI-first**: agentes de código são colaboradores de primeira classe.

- [`AGENTS.md`](AGENTS.md) é a fonte de verdade sobre como trabalhar aqui: convenções, comandos, regras.
- Toda decisão de arquitetura relevante vira um ADR em [`architecture/`](architecture/), para que humanos e agentes entendam o *porquê* das coisas sem depender de histórico de conversa.

## Licença

[MIT](LICENSE).
