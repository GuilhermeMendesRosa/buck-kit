import { useQueryClient } from "@tanstack/react-query"
import { useState, type FormEvent } from "react"

import type { Api, Schemas } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { EntryDialog, Field, MoneyInput, type EntryTarget } from "@/EntryDialog"
import { KindDot, LimitRuler } from "@/LimitRuler"
import {
  centsToInput,
  cn,
  formatDay,
  formatMoney,
  kindTotals,
  monthLabel,
  monthName,
  parseCents,
  saveOrToast,
  sumCents,
} from "@/lib/utils"

type BalanceProps = {
  api: Api
  month: string
  view: Schemas["MonthView"]
  /** Uma coluna só, para ficar ao lado dos Gastos na tela larga. */
  compact?: boolean
}

export const LEGEND = [
  ["recurring", "Recorrente"],
  ["installment", "Parcelas"],
  ["one_off", "Pontual"],
  ["estimate", "Estimativas"],
] as const

/** Na coluna ao lado dos Gastos, tudo empilhado e o valor principal menor. */
function balanceLayout(compact?: boolean) {
  return compact
    ? { top: "", hero: "sm:text-6xl", incomes: "" }
    : { top: "sm:grid-cols-[1fr_340px]", hero: "sm:text-[76px]", incomes: "sm:grid-cols-2" }
}

export function Balance({ api, month, view, compact }: BalanceProps) {
  const layout = balanceLayout(compact)
  const [entry, setEntry] = useState<EntryTarget | null>(null)
  const [editingGoal, setEditingGoal] = useState(false)
  const { summary, incomes } = view
  const totals = kindTotals(view.expenses.filter((expense) => !expense.planned))
  const empty =
    incomes.length === 0 && view.expenses.length === 0 && summary.savings_goal_cents === 0
  const fixed = incomes.filter((income) => income.kind === "fixed")
  const variable = incomes.filter((income) => income.kind === "variable")
  const goalButton = (className: string) => (
    <Button variant="outline" className={className} onClick={() => setEditingGoal(true)}>
      Editar meta de poupança
    </Button>
  )

  return (
    <div className="flex flex-col gap-5 sm:gap-8">
      <div className={cn("grid items-end gap-5 sm:gap-10", layout.top)}>
        <div>
          <div
            className={cn(
              "rounded-xl px-5 py-5 sm:px-7 sm:py-6",
              empty ? "bg-secondary" : "bg-brand text-white",
            )}
          >
            <div className={cn("text-sm sm:text-base", empty ? "text-muted-foreground" : "text-white/80")}>
              Ainda dá pra gastar<span className="hidden sm:inline"> em {monthName(month)}</span>
            </div>
            <div
              className={cn(
                "mt-1 font-display text-4xl leading-none font-bold tabular-nums sm:mt-2 sm:text-5xl",
                layout.hero,
                empty && "text-muted-foreground/50",
              )}
            >
              {formatMoney(summary.remaining_cents)}
            </div>
          </div>
          <LimitRuler totals={totals} limitCents={summary.limit_cents} className="mt-4 h-3 sm:mt-6 sm:h-4" />
          {!empty && (
            <div className="mt-3 hidden flex-wrap gap-x-5 gap-y-1 text-sm whitespace-nowrap text-muted-foreground sm:flex">
              {LEGEND.map(([kind, label]) => (
                <span key={kind} className="flex items-center gap-2">
                  <KindDot kind={kind} />
                  {label} {formatMoney(totals[kind])}
                </span>
              ))}
            </div>
          )}
          {summary.income_cents > 0 && (
            <div className="mt-4 flex items-baseline justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3">
              <div>
                <div className="text-sm text-muted-foreground">Entrou em {monthName(month)}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  fixo {formatMoney(summary.fixed_income_cents)} + variável{" "}
                  {formatMoney(summary.income_cents - summary.fixed_income_cents)}
                </div>
              </div>
              <div className="font-display text-xl font-bold whitespace-nowrap tabular-nums sm:text-2xl">
                {formatMoney(summary.income_cents)}
              </div>
            </div>
          )}
        </div>

        {empty ? (
          <Card className="p-5 text-sm text-muted-foreground ring-border">
            Sem entradas nem meta neste mês. Comece pelo salário: o limite aparece assim que houver
            entrada.
          </Card>
        ) : (
          <Card className="gap-0 p-4 text-sm ring-border sm:p-5">
            <MonthAccount summary={summary} hasVariable={variable.length > 0} />
            {goalButton("mt-4 hidden w-full sm:inline-flex")}
          </Card>
        )}
      </div>

      <div className={cn("grid gap-5 sm:gap-6", layout.incomes)}>
        <IncomeList
          title="Entradas fixas"
          dateColumn="Desde"
          incomes={fixed}
          when={(income) => (income.start_month ? monthLabel(income.start_month) : "")}
          addLabel="Adicionar entrada fixa"
          emptyTitle="Nenhuma entrada fixa"
          emptyText="Salário e o que mais cai todo mês."
          primaryEmptyButton
          onAdd={() => setEntry({ entity: "income", kind: "fixed" })}
          onEdit={(item) => setEntry({ entity: "income", kind: "fixed", item })}
        />
        <IncomeList
          title="Entradas variáveis"
          dateColumn="Data"
          incomes={variable}
          when={(income) => (income.date ? formatDay(income.date) : "")}
          addLabel="Adicionar entrada variável"
          emptyTitle="Nenhuma entrada variável"
          emptyText="13º, PLR, férias e outras entradas avulsas."
          releasedColumn
          onAdd={() => setEntry({ entity: "income", kind: "variable" })}
          onEdit={(item) => setEntry({ entity: "income", kind: "variable", item })}
        />
      </div>
      {goalButton("w-full sm:hidden")}

      <EntryDialog
        api={api}
        month={month}
        target={entry}
        categories={[]}
        onClose={() => setEntry(null)}
      />
      <GoalDialog
        api={api}
        month={month}
        summary={summary}
        open={editingGoal}
        onClose={() => setEditingGoal(false)}
      />
    </div>
  )
}

/** A conta do mês (ADR 0013): de onde sai o Limite, o Restante e o planejado à parte. */
function MonthAccount({ summary, hasVariable }: { summary: Schemas["MonthSummary"]; hasVariable: boolean }) {
  return (
    <>
      <Line label="Entradas fixas" value={summary.fixed_income_cents} />
      <Line label="− Meta de poupança" value={summary.savings_goal_cents} />
      {hasVariable && <Line label="+ Variáveis liberadas" value={summary.released_cents} />}
      <Line label="Limite" value={summary.limit_cents} total />
      <Line label="− Gasto no mês" value={summary.spent_cents} />
      <Line label="Restante" value={summary.remaining_cents} total className="hidden text-primary sm:flex" />
      {summary.planned_cents !== 0 && (
        <Line
          label="Planejado (fora do limite)"
          value={summary.planned_cents}
          className="mt-1 border-t border-dashed border-border pt-2"
        />
      )}
    </>
  )
}

function Line({
  label,
  value,
  total,
  className,
}: {
  label: string
  value: number
  total?: boolean
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex justify-between py-1",
        total && "mt-1 border-t border-border pt-2 font-semibold",
        className,
      )}
    >
      <span className={total ? undefined : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums">{formatMoney(value)}</span>
    </div>
  )
}

type Income = Schemas["Income"]

type IncomeListProps = {
  title: string
  dateColumn: string
  incomes: Income[]
  when: (income: Income) => string
  addLabel: string
  emptyTitle: string
  emptyText: string
  primaryEmptyButton?: boolean
  /** Coluna "Pro limite" (entradas variáveis, ADR 0013). */
  releasedColumn?: boolean
  onAdd: () => void
  onEdit: (income: Income) => void
}

function IncomeList(props: IncomeListProps) {
  const { title, dateColumn, incomes, when, addLabel, releasedColumn, onAdd, onEdit } = props
  if (incomes.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-input p-8 text-center">
        <div className="font-display text-lg font-semibold">{props.emptyTitle}</div>
        <div className="mt-1 text-sm text-muted-foreground">{props.emptyText}</div>
        <Button
          variant={props.primaryEmptyButton ? "default" : "outline"}
          className="mt-4"
          aria-label={addLabel}
          onClick={onAdd}
        >
          + {addLabel}
        </Button>
      </div>
    )
  }
  return (
    <Card className="gap-2 p-4 ring-border sm:p-5">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base font-semibold sm:text-lg">{title}</h2>
        <Button variant="outline" size="sm" aria-label={addLabel} onClick={onAdd}>
          <span className="sm:hidden">+</span>
          <span className="hidden sm:inline">+ Adicionar</span>
        </Button>
      </div>

      <ul className="sm:hidden">
        {incomes.map((income) => (
          <li key={income.id}>
            <button
              type="button"
              className="flex w-full justify-between py-1 text-left text-sm"
              onClick={() => onEdit(income)}
            >
              <span>
                {income.name}
                {income.kind === "variable" && `, ${when(income)}`}
                {releasedColumn && (
                  <span className="block text-xs text-muted-foreground">
                    · {formatMoney(income.released_cents)} pro limite
                  </span>
                )}
              </span>
              <span className="tabular-nums">{formatMoney(income.amount_cents)}</span>
            </button>
          </li>
        ))}
      </ul>

      <Table className="hidden sm:table">
        <TableHeader>
          <TableRow>
            <TableHead>Nome</TableHead>
            <TableHead>{dateColumn}</TableHead>
            {releasedColumn && <TableHead className="text-right">Pro limite</TableHead>}
            <TableHead className="text-right">Valor</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {incomes.map((income) => (
            <TableRow key={income.id}>
              <TableCell>{income.name}</TableCell>
              <TableCell className="text-muted-foreground">{when(income)}</TableCell>
              {releasedColumn && (
                <TableCell className="text-right text-muted-foreground tabular-nums">
                  {formatMoney(income.released_cents)}
                </TableCell>
              )}
              <TableCell className="text-right tabular-nums">{formatMoney(income.amount_cents)}</TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Editar ${income.name}`}
                  onClick={() => onEdit(income)}
                >
                  ⋯
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter className="bg-transparent">
          <TableRow>
            <TableCell colSpan={releasedColumn ? 3 : 2}>Total</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(sumCents(incomes))}</TableCell>
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </Card>
  )
}

type GoalDialogProps = {
  api: Api
  month: string
  summary: Schemas["MonthSummary"]
  open: boolean
  onClose: () => void
}

function GoalDialog({ api, month, summary, open, onClose }: GoalDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] gap-5 overflow-y-auto p-6 sm:max-w-md" showCloseButton={false}>
          <GoalForm api={api} month={month} summary={summary} onClose={onClose} />
        </DialogContent>
      )}
    </Dialog>
  )
}

function GoalForm({ api, month, summary, onClose }: Omit<GoalDialogProps, "open">) {
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState(() => centsToInput(summary.savings_goal_cents))
  const goal = parseCents(amount)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const saved = await saveOrToast(
      () =>
        api.PUT("/api/goals/{month}", {
          params: { path: { month } },
          body: { savings_goal_cents: goal },
        }),
      "Meta não salva",
    )
    if (saved) {
      await queryClient.invalidateQueries({ queryKey: ["month"] })
      onClose()
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle className="font-display text-xl font-semibold">Meta de poupança</DialogTitle>
        <DialogDescription>
          Vale de {monthLabel(month)} em diante, até você mudar de novo.
        </DialogDescription>
      </DialogHeader>
      <Field label="Guardar por mês">
        {(id) => (
          <MoneyInput id={id} value={amount} onChange={setAmount} className="h-12 font-display text-xl" />
        )}
      </Field>
      <div className="flex justify-between rounded-md border border-border bg-secondary px-3 py-2.5 text-sm">
        <span className="text-muted-foreground">Limite de gastos em {monthLabel(month)}</span>
        <span className="font-semibold tabular-nums">
          {formatMoney(summary.fixed_income_cents + summary.released_cents - goal)}
        </span>
      </div>
      <DialogFooter className="m-0 flex-row justify-end gap-2 border-t-0 bg-transparent p-0">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit">Salvar meta</Button>
      </DialogFooter>
    </form>
  )
}
