# 0007. Dinheiro em centavos inteiros

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

Ponto flutuante não representa valores como 0,10 com exatidão, e somar milhares de lançamentos em `f64` acumula erro. Num app de finanças, o total tem que bater ao centavo com a fatura.

## Decisão

Todo valor monetário é um **inteiro em centavos**: `i64` no Rust, `INTEGER` no SQLite e `number` inteiro no TS (seguro até 2^53). A conversão para reais só acontece na borda: formatação na UI (`Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'})`) e parsing do input. Cashback é valor negativo. Só existe uma moeda, BRL.

## Alternativas consideradas

- **Decimal (rust_decimal + string no JSON):** exato, mas mais pesado em três camadas, sem ganho para uma moeda só.
- **Float:** é o erro que a decisão evita.

## Consequências

- O OpenAPI documenta os campos como `amount_cents`, e o nome do campo deixa a unidade explícita.
- O cálculo da antecipação de parcelas (taxa ao mês) arredonda para centavo em um ponto só, documentado na função.
