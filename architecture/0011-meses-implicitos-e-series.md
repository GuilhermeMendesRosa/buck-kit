# 0011. Meses implícitos, séries e meta de poupança herdada

- **Status:** Proposto
- **Data:** 2026-12-03
- **Substitui:** —
- **Substituído por:** —

## Contexto

No Notion, cada mês é uma página criada à mão, e os gastos recorrentes são copiados de um mês para o outro. O buck-kit precisa de um modelo no banco para meses, entradas, gastos recorrentes, parcelamentos, estimativas e a meta de poupança, em que editar um valor hoje não reescreva o passado.

## Decisão

- **Meses são o calendário.** Não existe tabela de meses: todo mês `YYYY-MM` existe, e mês sem lançamento é só vazio (a API devolve 200).
- **Séries.** Gasto recorrente, estimativa e entrada fixa têm `start_month` e `end_month` opcional. Parcelamento tem `start_month` e `installments` (N); no mês M a parcela é k = M − início + 1, de 1 a N. Nada é copiado entre meses.
- **Pontual e entrada variável** pertencem a um mês (`month`) e têm `date`.
- **Editar ou remover uma série no mês M vale daqui pra frente:** a edição encerra a série em M−1 e cria outra a partir de M; remover encerra em M−1. Se a série começa em M, a edição substitui e a remoção apaga. Parcelamento edita ou apaga a compra inteira.
- **Meta de poupança** (`goals`, chave `month`) vale do mês definido em diante: o mês M usa a última definição ≤ M; sem nenhuma, 0.
- **Balanço:** Entradas = Σ fixas + Σ variáveis; Limite = Entradas − Meta de poupança; Gasto = Σ de recorrentes, parcelas do mês, pontuais e estimativas; Restante = Limite − Gasto.
- **Categorias** são uma lista fixa criada na migration, usada só em gastos.
- Valores em `INTEGER` de centavos ([0007](0007-dinheiro-em-centavos-inteiros.md)).

## Alternativas consideradas

- **Tabela de meses criada pelo usuário:** um passo a mais sem ganho; o mês vazio já é vazio.
- **Cópia preguiçosa dos recorrentes para cada mês:** duplica dado e complica a edição em massa.
- **Editar a série inteira (passado incluso):** reescreve meses já fechados.

## Consequências

- O histórico fica intacto: o mês anterior à edição mantém o valor antigo.
- Edição "só este mês" de uma série não existe; se fizer falta, vira um ADR.
- A regra do mês de consumo (fechamento no dia 3) fica fora deste modelo e entra com o MCP.
