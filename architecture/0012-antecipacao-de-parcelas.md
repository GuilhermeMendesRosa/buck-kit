# 0012. Antecipação de parcelas

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

As compras são parceladas no máximo sem juros e, conforme o mês está mais vazio ou mais cheio, parte das parcelas é antecipada com o desconto que o app do banco oferece. O modelo do [0011](0011-meses-implicitos-e-series.md) só conhece a parcela k = M − início + 1 de N, sem como registrar que a compra termina mais cedo nem quanto custou antecipar.

## Decisão

- **Tabela própria** `installment_prepayments` (`expense_id` com `ON DELETE CASCADE`, `month`, `count`, `discount_cents`, único por compra e mês). A compra continua com o N original.
- **Saem as últimas parcelas.** A parcela k existe no mês M se k ≤ N − Σ`count` das antecipações de meses antes de M. Nos meses seguintes a compra continua "k de N" e some antes.
- **No mês da antecipação**, o gasto da compra é a parcela do mês + `count` × parcela − desconto, na mesma linha, com o mesmo pagamento e categoria. A trilha marca como antecipadas as Σ`count` das antecipações até o mês.
- **Desconto em centavos, informado à mão** ([0007](0007-dinheiro-em-centavos-inteiros.md)), entre zero e o valor antecipado (exclusive).
- **Validação do conjunto:** uma antecipação no mês A vale se existe a parcela k_A em A e k_A + `count` ≤ N − Σ`count` das antecipações antes de A. Uma antecipação nova que faça uma posterior deixar de valer é recusada (422).
- **Criar e desfazer**, sem editar. Mudar o início ou o N de uma compra com antecipação é recusado (422); apagar a compra apaga as antecipações.

## Alternativas consideradas

- **Reduzir N e lançar um gasto pontual:** perde o N original e não dá para desfazer.
- **Antecipar as próximas parcelas:** abre buraco nos meses seguintes e não é o padrão do cartão.
- **Desconto por taxa % a.a.:** o app do banco mostra o valor em reais; a taxa fica para um simulador.

## Consequências

- O histórico da compra fica intacto e a antecipação é desfazível; dá para planejar antecipações em meses futuros.
- Cada mês só vê as antecipações de meses até ele.
- Corrigir uma antecipação é desfazer e criar de novo.
