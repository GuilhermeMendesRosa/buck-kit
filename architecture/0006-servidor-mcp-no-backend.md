# 0006. Servidor MCP no backend

- **Status:** Substituído por 0018
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** [0018](0018-mcp-com-tools-geradas-do-openapi.md)

## Contexto

Hoje os gastos são lançados e analisados conversando com o Claude (skill `gastos-notion`, sobre o Notion). O app precisa manter isso: falar "gastei 50 no mercado" ou "como tá dezembro?" no Claude do celular, do claude.ai ou do Claude Code, e o dado cair no buck-kit.

## Decisão

- O binário do backend expõe um **servidor MCP remoto** (transporte Streamable HTTP em `/mcp`) com **rmcp**, o SDK oficial de MCP em Rust.
- As tools do MCP chamam a **mesma camada de domínio** que a API REST. Regra de negócio não fica duplicada no handler do MCP.
- As tools espelham o que a `gastos-notion` faz hoje: lançar, editar e remover gasto, ver o resumo do mês (limite, semana, ritmo), comparar meses, ver orçamento e caixinhas.
- Ele é conectado ao claude.ai como conector personalizado. A autenticação (OAuth, exigido pelos conectores) entra no ADR de auth.

## Alternativas consideradas

- **Chat próprio dentro do app (chamando a API do Claude):** duplica o que o Claude já faz e exige guardar chave de API na VPS. Fica para depois, se fizer falta.
- **Manter o Notion como interface de IA:** é o que o app substitui.

## Consequências

- Toda regra de domínio precisa morar fora dos handlers, com testes na camada de domínio.
- A skill `gastos-notion` passa a ser substituída por um conector, e as regras dela (mês de consumo, fechamento da fatura no dia 3, estimativas) viram código testado.
- O MCP é uma porta de entrada pública, e a auth dele tem que estar pronta antes do primeiro deploy.
