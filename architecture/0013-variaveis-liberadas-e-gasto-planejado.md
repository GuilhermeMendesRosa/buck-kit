# 0013. Entradas variáveis liberadas e gasto planejado

- **Status:** Proposto
- **Data:** 2026-12-04
- **Substitui:** a linha "Balanço" do [0011](0011-meses-implicitos-e-series.md)
- **Substituído por:** —

## Contexto

No [0011](0011-meses-implicitos-e-series.md), o Limite do mês é Σ de todas as entradas − Meta de poupança. Uma entrada variável grande (13º, PLR) vira limite inteiro, quando a intenção é poupar a maior parte dela. Do outro lado, uma compra juntada com antecedência (ex.: um celular no Pix) precisa ficar registrada como gasto, mas não deve consumir o limite do mês.

## Decisão

- **Liberado por entrada variável.** Cada entrada variável tem `released_cents`, a parte dela que vai pro limite, com 0 ≤ liberado ≤ valor (senão 422). O padrão de entrada nova é 0; as variáveis que já existiam ficam com liberado = valor, para nenhum mês mudar de número. Entrada fixa não tem liberado (grava 0) e conta inteira.
- **Balanço:** Limite = Σ fixas − Meta de poupança + Σ liberado das variáveis; Gasto = Σ dos gastos não planejados do mês (antecipações inclusive); Restante = Limite − Gasto. O resto da variável é poupança implícita.
- **Gasto planejado.** Qualquer gasto tem `planned` (padrão falso). O planejado continua registrado e somado no total da sua aba, mas fica fora do Gasto, do Restante e da régua; o mês mostra a soma dos planejados (antecipações inclusive) à parte, como "Planejado (fora do limite)".
- Mudar `planned` segue as regras de edição do [0011](0011-meses-implicitos-e-series.md): série vale daqui pra frente, parcelamento muda a compra inteira, pontual muda direto.
- **Contrato:** o resumo do mês mantém `income_cents` (Σ de todas as entradas) e traz `fixed_income_cents`, `released_cents` e `planned_cents`; o web só lê esses números.

## Alternativas consideradas

- **Percentual global das variáveis pro limite:** não deixa decidir caso a caso (13º ≠ PLR).
- **Meta de poupança separada para variáveis:** mais um conceito para o mesmo efeito.
- **Planejado como categoria ou tipo de gasto:** é ortogonal ao tipo (um planejado pode ser parcelado ou pontual) e à categoria.

## Consequências

- O 13º deixa de inflar o limite por padrão; o dev decide quanto liberar.
- Compras juntadas ficam no histórico sem distorcer o "Ainda dá pra gastar".
- De onde sai o dinheiro do planejado (caixinha, reserva) fica fora do modelo.
