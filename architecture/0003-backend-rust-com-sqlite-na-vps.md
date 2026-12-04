# 0003. Backend em Rust com SQLite, numa VPS própria

- **Status:** Aceito
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

Os dados são de uma pessoa só, com volume pequeno (poucos milhares de lançamentos por ano). O dev já tem uma VPS e quer controle sobre os próprios dados financeiros, sem depender de um banco gerenciado.

## Decisão

- Backend em **Rust**, na pasta `api/`, com **axum** (HTTP) e **tokio**.
- Banco **SQLite** (modo WAL), acessado com **sqlx**, que verifica as queries contra o schema em tempo de compilação. As migrations ficam em `api/migrations/` e são aplicadas pelo próprio binário ao subir.
- Um único binário serve a API REST ([0005](0005-contrato-openapi-com-tipos-gerados.md)) e o MCP ([0006](0006-servidor-mcp-no-backend.md)).
- A VPS roda o binário com systemd e um proxy reverso com TLS automático (ex.: Caddy). O detalhe de deploy, de backup do SQLite e de autenticação fica para ADRs próprios, antes do primeiro deploy.

## Alternativas consideradas

- **Supabase ou outro Postgres gerenciado:** menos código de auth, mas os dados ficam com terceiros e o dev já tem a VPS.
- **Postgres na VPS:** mais um serviço para manter, sem necessidade com esse volume.
- **Node/TS no backend:** uma linguagem só no projeto, mas o dev quer Rust. O tipo forte do Rust também segura bem o código gerado por agente.

## Consequências

- Backup é copiar um arquivo, mas precisa de rotina, porque um disco perdido leva tudo.
- O tempo de compilação do Rust deixa o ciclo do agente mais lento que o do TS. Os testes precisam ser rápidos para compensar.
- O `sqlx` em modo offline (`cargo sqlx prepare`) é necessário para compilar no CI sem banco.
