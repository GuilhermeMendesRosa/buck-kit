# 0017. Gráficos com o chart do shadcn e a aba Análise

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O app ganha uma aba Análise com a evolução do gasto e da poupança mês a mês, onde foi o dinheiro no mês e a comparação com outro mês. Até aqui não havia nenhum componente de gráfico. O [ADR 0004](0004-componentes-com-shadcn-ui.md) pede que um componente novo venha do registry do shadcn quando ele existir, e o [ADR 0010](0010-bibliotecas-do-web-app.md) diz que o app não tem roteador e que uma segunda tela pediria um ADR de roteador.

## Decisão

- **Gráficos com o componente `chart` do shadcn** (`npx shadcn@latest add chart`), que embrulha o Recharts e lê as cores das variáveis do tema (`--rec`, `--par`, `--pon`, `--est`, `--positive`, `--destructive`). O Recharts entra como dependência do `web/`.
- **Recharts só onde o desenho importa**: as séries mês a mês (gasto empilhado por tipo com a linha do limite; poupado com a linha da meta). Rankings e comparações por categoria ficam em listas HTML, que leem melhor no celular e já são acessíveis.
- **A Análise é a terceira aba do mesmo `Tabs`**, ao lado de Balanço e Gastos, com o mesmo seletor de mês. Continua sem roteador: é a mesma tela com outra aba, não uma segunda tela.
- **Os dados vêm de `GET /api/trends?to=YYYY-MM&months=N`**, que monta a série no domínio (Rust) reaproveitando a visão do mês, para que o MCP possa usar a mesma regra depois.

## Alternativas consideradas

- **SVG desenhado à mão:** sem dependência, mas eixos, escalas e tooltips viram código nosso para manter.
- **Chart.js:** fora do registry do shadcn, com outro modelo de tema (canvas, sem variáveis CSS).
- **Rota própria para a Análise:** exigiria um roteador; uma aba resolve.

## Consequências

- O bundle do `web/` cresce com o Recharts.
- O desenho do Recharts não é testado no jsdom (sem layout); os testes conferem os textos e as listas acessíveis.
- Se a Análise crescer a ponto de precisar de link próprio, entra o ADR de roteador.
