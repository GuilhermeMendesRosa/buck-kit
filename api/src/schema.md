# Banco do buck-kit

App de finanças pessoais de uma pessoa: entradas, gastos, metas de poupança. SQLite.

Regras gerais:

- **Dinheiro é sempre inteiro em centavos** (`*_cents`). R$ 230,40 = `23040`. Divida por 100 só para exibir.
- **Mês** é texto `AAAA-MM` e **data** é texto `AAAA-MM-DD`; os dois comparam certo como texto.
- Não existe tabela de meses: o mês é calculado expandindo séries e parcelamentos. Uma linha de `expenses` ou `incomes` pode valer para muitos meses.
- **Para números que batem com o app, prefira as tools `get_month` e `get_trends`**; use SQL para cortes que elas não dão. Se for calcular no SQL, siga as regras de expansão abaixo.
- O balanço do mês é: limite = entradas fixas − meta de poupança + variáveis liberadas; gasto = soma dos gastos não planejados que caem no mês (antecipações inclusas); restante = limite − gasto.

## `categories`

Lista fixa de categorias de gasto (criada pela migration).

- `id`: identificador. `17` é "Outros".
- `emoji`: emoji da categoria.
- `name`: nome da categoria (ex.: Mercado, Comida fora, Viagem).

## `incomes`

Entradas de dinheiro.

- `id`: identificador.
- `name`: descrição (ex.: Salário).
- `amount_cents`: valor por mês em que a entrada cai, em centavos.
- `kind`: `fixed` ou `variable`.
  - `fixed`: série mensal. Cai em todo mês de `start_month` até `end_month`, inclusive; `end_month` NULL = sem fim. Entra no limite inteira.
  - `variable`: cai só no `month`, recebida em `date`. Só a parte `released_cents` entra no limite.
- `month`: mês da entrada variável (NULL na fixa).
- `date`: data da entrada variável (NULL na fixa).
- `start_month`: primeiro mês da entrada fixa (NULL na variável).
- `end_month`: último mês da entrada fixa, inclusive; NULL = sem fim.
- `released_cents`: na variável, quanto dela vai para o limite do mês (de 0 a `amount_cents`); 0 na fixa.

## `expenses`

Gastos.

- `id`: identificador.
- `name`: descrição.
- `amount_cents`: valor em centavos. Em série, é o valor de cada mês; em parcelamento, o valor de **cada parcela**. Negativo = cashback.
- `kind`: como o gasto se espalha pelos meses.
  - `one_off` (pontual): cai só no `month`, feito em `date`.
  - `recurring` (recorrente) e `estimate` (estimativa, ex.: mercado do mês): série mensal de `start_month` até `end_month`, inclusive; `end_month` NULL = sem fim.
  - `installment` (parcelado): `installments` parcelas mensais a partir de `start_month`. A parcela k cai em `start_month + (k − 1)` meses. Antecipações (`installment_prepayments`) tiram as últimas parcelas.
- `payment`: `credit` (cartão de crédito) ou `debit`. Informativo: não muda o mês em que o gasto cai.
- `category_id`: categoria (`categories.id`).
- `month`: mês do gasto pontual (NULL nos outros tipos).
- `date`: data do gasto pontual (NULL nos outros tipos).
- `start_month`: primeiro mês da série ou do parcelamento.
- `end_month`: último mês da série (recorrente e estimativa), inclusive; NULL = sem fim. NULL no parcelado.
- `installments`: número total de parcelas do parcelado (NULL nos outros tipos).
- `planned`: 1 = gasto planejado: registrado, mas fora do limite e do gasto do mês (aparece à parte). 0 = gasto normal.

Editar ou remover uma série "deste mês em diante" encerra a série antiga no mês anterior (`end_month`) e, na edição, cria uma nova a partir do mês. Por isso o mesmo gasto pode aparecer como várias linhas com intervalos que não se sobrepõem.

## `goals`

Meta de poupança.

- `month`: mês em que a meta passa a valer.
- `savings_goal_cents`: meta em centavos. Vale para esse mês e para os seguintes até a próxima meta definida (a meta de um mês é a da linha com o maior `month` ≤ ele; sem nenhuma, 0). Ela sai do limite do mês.

## `installment_prepayments`

Antecipação de parcelas de um gasto parcelado.

- `id`: identificador.
- `expense_id`: o gasto parcelado (`expenses.id`). Apagar o gasto apaga as antecipações.
- `month`: mês em que a antecipação foi paga.
- `count`: quantas parcelas foram antecipadas. Saem as **últimas** parcelas da compra: nos meses seguintes, as parcelas além de `installments − (parcelas já antecipadas)` não caem mais.
- `discount_cents`: desconto obtido. No `month`, a antecipação soma `count × amount_cents − discount_cents` ao gasto do mês, além da parcela normal dele.

Há no máximo uma antecipação por gasto e mês.
