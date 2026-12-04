# 0016. Formato da importação do Notion

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O [ADR 0009](0009-importacao-unica-do-notion.md) decide que o histórico do Notion entra uma vez e deixa o formato para outro ADR. O Notion guarda os dados em duas tabelas de Finanças:

- **`gastos`:** uma página por mês, de Agosto/24 a Dezembro/27, sem Julho/25. Cada uma tem `⚙️ Salário`, `⚙️ Limite mensal` e as fórmulas `Gasto` e `Limite`.
- **`gastos_mensais`:** uma linha por gasto. Colunas `Valor` em reais, `Modalidade`, `Categoria` (emoji), `Tipo` e `Data`, mais a relação com o mês.

O conector MCP do Notion não lê fórmulas, e consultar linha a linha estoura a cota. Além disso, o modelo do buck-kit é diferente do Notion: lá cada mês tem uma cópia de cada recorrente e de cada parcela, e aqui são séries ([ADR 0011](0011-meses-implicitos-e-series.md)).

## Decisão

**Fonte:** o export em CSV do app do Notion ("Export → Markdown & CSV", com subpáginas), as duas tabelas acima. O export e o script de importação ficam fora do git. O script é descartável e roda uma vez.

**Gravação:** pela API de produção, com uma API key temporária que é revogada no fim. Antes de gravar, o script faz backup do banco.

### Mapeamento

- **Mês da linha:** a página de mês da relação, e não a `Data`.
- **Linhas descartadas:**
  - as que não estão ligadas a mês nenhum (cópias "(1)" do template);
  - as separadoras: `Modalidade` "-" e sem `Valor`;
  - as de valor zero.
- **Valor e modalidade:** o valor vira centavos inteiros ([ADR 0007](0007-dinheiro-em-centavos-inteiros.md)); Crédito vira `credit` e Débito vira `debit`.
- **Categoria:** cada emoji vai para a categoria de mesmo emoji. `➕` e as vazias vão para ❔ Outros.
- **Recorrente e Estimativa:** linhas iguais em nome, valor, modalidade e categoria, em meses seguidos, viram uma série `recurring` ou `estimate`.
  - O buraco de Julho/25 quebra a série.
  - A série que chega a Dezembro/27 fica sem mês final.
- **Parcelamento:** linhas "Item n/N" e antecipações "Item a-b/N", com ou sem `Tipo`, viram `installment` de N parcelas.
  - **Encadeamento:** as linhas da mesma compra são ligadas mês a mês. Cada linha precisa cair no mês seguinte ao da anterior, ter o mesmo N e a mesma modalidade, começar na parcela seguinte à última coberta, ter uma palavra do nome em comum (para aceitar "Óculos de Grau" e "Óculos") e ter valor por parcela até 15% diferente.
  - **Primeira parcela sem n/N:** quando "Item" vem no mês antes de "Item 2/N", com o mesmo valor, conta como a parcela 1.
  - **Nome e categoria:** o nome mais frequente, e a categoria mais frequente, ignorando ❔.
  - **Antecipação:** a linha "a-b/N" vira a parcela do mês mais uma antecipação de b − a parcelas ([ADR 0012](0012-antecipacao-de-parcelas.md)). O desconto é (b − a + 1) × parcela − valor da linha.
  - **Valor da parcela:** o valor mais frequente das linhas de uma parcela só. Se ficar abaixo do que alguma antecipação cobra por parcela, sobe até esse valor, porque o desconto não pode ser negativo.
  - **Quando vale:** a cadeia tem que começar na parcela 1 e ir até a parcela N, ou chegar a Dezembro/27. Parcelas depois de Dezembro/27 podem ficar fora do Notion.
- **Fallback:** o que não fecha vira `one_off` no mês da linha. Isso inclui:
  - compras que começaram antes de Agosto/24;
  - compras que atravessam Julho/25;
  - compras que somem no meio, como as abertas em Julho/26, que não aparecem a partir de Agosto/26;
  - parcelas que não se encaixam numa cadeia.
- **Pontual, sem Tipo e o resto:** viram `one_off`.
  - A data é a `Data` da linha, se ela cair no mês. Senão, é o dia 1.
  - Linhas sem `Tipo` que não são parcelas também viram `one_off`. São quase todas as de 2024 e 2025, e não dá para saber quais eram recorrentes.
- **Negativos:**
  - **Extras em `➕`** (13º, férias, PLR, presentes em dinheiro, reembolsos) viram entrada `variable` com valor e `released_cents` iguais ao módulo. Assim o dinheiro aumenta o limite como no Notion ([ADR 0013](0013-variaveis-liberadas-e-gasto-planejado.md)).
  - **Cashback** (`Tipo` Cashback, ou nome com "cashback"), além dos negativos em outras categorias, vira `one_off` negativo na categoria da linha.
- **Salário:** cada sequência de meses seguidos com o mesmo `⚙️ Salário` vira uma entrada `fixed` "Salário". Um mês sem valor herda o do anterior, e Julho/25 quebra a série.
- **Meta de poupança:** `⚙️ Salário − ⚙️ Limite mensal`. Ela é gravada só nos meses em que muda, porque a meta segue para os meses seguintes.
- **Fora da importação:**
  - `⚙️ Meta variável`, Δ por categoria e a tabela de orçamento por categoria, que o buck-kit não tem;
  - a coluna `Data` das recorrentes e estimativas.

### Conferência

Antes e depois de gravar, para cada um dos 40 meses:

- **Gasto do buck-kit** = `Gasto` do Notion + os extras em `➕`, que saíram do gasto e viraram entrada, + a diferença das parcelas.
- **Restante do buck-kit** = `Limite` do Notion − a diferença das parcelas.

A diferença das parcelas aparece nos meses em que a parcela do Notion tem um valor diferente do valor único do buck-kit, como em arredondamentos e na última parcela. O script calcula essa diferença linha a linha. Se um mês não bater com ela, a importação para.

## Alternativas consideradas

- **Ler pelo MCP do Notion:** gasta a cota do plano numa consulta por mês e por linha escondida, e não lê fórmulas, então a conferência ficaria sem o total do Notion.
- **Uma linha do Notion para cada gasto pontual:** fica mais fiel linha a linha, mas o buck-kit teria centenas de cópias de recorrentes e parcelas. Editar uma assinatura ou antecipar parcelas ([ADR 0012](0012-antecipacao-de-parcelas.md)) deixaria de funcionar no histórico.
- **Extras como gasto negativo:** fecha o Restante do mesmo jeito, mas esconde a renda extra do mês e infla o Gasto para baixo.

## Consequências

- **Julho/25:** existe no buck-kit sem entrada e sem gasto, porque o Notion não tem esse mês.
- **Meses do Notion:** o Gasto difere pelos extras. Em 13 meses, o Gasto e o Restante também diferem por centavos, por causa da diferença das parcelas. O maior caso é R$ 6,28, em Março/25.
- **Depois de Dezembro/27:** séries sem mês final e parcelas restantes continuam aparecendo, o que é o comportamento certo de série.
- **Recorrentes antigos sem `Tipo`:** ficam como pontuais. Editar um deles não propaga para os outros meses.
- **Notion:** vira só arquivo, como manda o ADR 0009.
