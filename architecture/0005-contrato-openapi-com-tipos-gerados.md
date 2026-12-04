# 0005. Contrato OpenAPI gerado do Rust, com o cliente TS gerado dele

- **Status:** Aceito
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O código precisa ser fácil para agentes. O erro mais comum de agente num projeto com duas linguagens é o tipo do frontend divergir do backend sem nenhum compilador reclamar.

## Decisão

- O backend declara o contrato com **utoipa** e publica o `openapi.json`, que é versionado no repo.
- O `web/` gera os tipos com **openapi-typescript** e chama a API com **openapi-fetch**. Tipo de resposta escrito à mão é proibido.
- Um teste do backend falha se o `openapi.json` versionado estiver diferente do gerado. Assim, mudar o contrato sem regerar quebra o build.

## Alternativas consideradas

- **Tipos à mão nos dois lados:** é exatamente o desvio que a decisão quer evitar.
- **tRPC ou GraphQL:** tRPC exige backend em TS; GraphQL é peso demais para um app de uma pessoa.
- **ts-rs (tipos direto das structs):** gera os tipos, mas não as rotas nem os status, e o MCP não aproveita.

## Consequências

- Mudar a API é: mudar o Rust, regerar o `openapi.json` e os tipos, e o `tsc` aponta o que quebrou no `web/`.
- As descrições do OpenAPI também servem de documentação para as tools do MCP.
