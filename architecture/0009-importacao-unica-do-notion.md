# 0009. Importação única do histórico do Notion

- **Status:** Aceito
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

Os gastos estão no Notion desde Agosto/24: uma página por mês (com salário, limite e meta), uma linha por gasto e uma tabela de orçamento com caixinhas. Comparar meses e projetar ritmo depende desse histórico.

## Decisão

O buck-kit vira a fonte da verdade. O histórico do Notion entra **uma vez**, por uma importação; depois disso o Notion fica só como arquivo, sem sincronização nos dois sentidos. O export bruto e o banco gerado nunca entram no git.

O formato da importação (export do Notion em CSV ou leitura pelo MCP do Notion, mapeamento de categorias e tipos, tratamento das linhas separadoras do template e das fórmulas) fica para o ADR do card de importação.

## Alternativas consideradas

- **Notion como backend:** fica preso às fórmulas, à cota de consulta e às limitações do conector.
- **Começar do zero:** perde as comparações entre meses.

## Consequências

- A importação precisa conferir os totais de cada mês contra o Notion antes de o Notion ser aposentado.
- As regras que hoje vivem na skill `gastos-notion` (mês de consumo, fechamento da fatura no dia 3, estimativas, antecipação) viram código e teste no buck-kit.
