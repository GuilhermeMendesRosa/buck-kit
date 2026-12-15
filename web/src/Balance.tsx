import { useQueryClient } from "@tanstack/react-query"
import { ChevronDown, Plus } from "lucide-react"
import { useId, useState, type FormEvent, type ReactNode } from "react"

import type { Api, Schemas } from "@/api/client"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { EntryDialog, Field, Grabber, MoneyInput, SHEET, type EntryTarget } from "@/EntryDialog"
import { KindDot, LimitRuler } from "@/LimitRuler"
import { useMediaQuery } from "@/lib/use-media-query"
import {
  centsToInput,
  cn,
  currentMonth,
  formatDay,
  formatMoney,
  kindTotals,
  monthLabel,
  monthName,
  monthShort,
  parseCents,
  saveOrToast,
  sumCents,
  today,
} from "@/lib/utils"

type BalanceProps = {
  api: Api
  month: string
  view: Schemas["MonthView"]
}

export const LEGEND = [
  ["recurring", "Recorrente"],
  ["installment", "Parcelas"],
  ["one_off", "Pontual"],
  ["estimate", "Estimativas"],
] as const

const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 })

/** Hoje ("2026-12-03"): o dia, quantos dias o mês tem e quantos faltam contando hoje. */
function monthPace(date: string): { day: number; days: number; left: number } {
  const [year, month, day] = date.split("-").map(Number)
  const days = new Date(year, month, 0).getDate()
  return { day, days, left: days - day + 1 }
}

/** "R$ 549" e ",10" separados: os centavos saem menores no hero. */
function splitCents(cents: number): [string, string] {
  const whole = Math.trunc(cents / 100)
  return [formatMoney(whole * 100).replace(/,00$/, ""), `,${String(Math.abs(cents % 100)).padStart(2, "0")}`]
}

export function Balance({ api, month, view }: BalanceProps) {
  const [entry, setEntry] = useState<EntryTarget | null>(null)
  const [editingGoal, setEditingGoal] = useState(false)
  const { summary, incomes } = view
  const totals = kindTotals(view.expenses.filter((expense) => !expense.planned))
  const empty =
    incomes.length === 0 && view.expenses.length === 0 && summary.savings_goal_cents === 0
  // Por dia, hoje e ritmo só fazem sentido no mês que está correndo.
  const pace = month === currentMonth() && !empty ? monthPace(today()) : null
  const sorted = [...incomes].sort((a, b) => Number(a.kind === "variable") - Number(b.kind === "variable"))

  return (
    <section aria-label="Balanço">
      <Hero month={month} remaining={summary.remaining_cents} empty={empty} daysLeft={pace?.left} />

      <div className="relative mt-[22px] mb-1.5 pb-[22px]">
        <LimitRuler totals={totals} limitCents={summary.limit_cents} />
        {pace && (
          <>
            <i
              aria-hidden
              className="absolute -top-[5px] h-6 w-0.5 -translate-x-px rounded-xs bg-foreground"
              style={{ left: `${((pace.day - 0.5) / pace.days) * 100}%` }}
            />
            <span
              className="absolute top-6 -translate-x-1/2 text-xs whitespace-nowrap text-muted-foreground"
              style={{ left: `${((pace.day - 0.5) / pace.days) * 100}%` }}
            >
              hoje, {pace.day}/{month.slice(5)}
            </span>
          </>
        )}
      </div>
      {pace && summary.limit_cents > 0 && (
        <p className="mt-1 text-[.9375rem]">
          Você usou <b>{percent.format(summary.spent_cents / summary.limit_cents)}</b> do limite com{" "}
          <b>{percent.format(pace.day / pace.days)}</b> do mês corrido.
        </p>
      )}
      <ul className="mt-[18px] grid grid-cols-2 gap-x-5 gap-y-2.5 text-sm">
        {LEGEND.map(([kind, label]) => (
          <li key={kind} className="flex items-center gap-2">
            <KindDot kind={kind} />
            {label}
            <span className="ml-auto tabular-nums">{formatMoney(totals[kind])}</span>
          </li>
        ))}
      </ul>

      {!empty && <MonthAccount summary={summary} hasVariable={incomes.some((income) => income.kind === "variable")} />}

      <div className="mt-7">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Entradas</h2>
          <span className="ml-auto text-sm text-muted-foreground tabular-nums">{formatMoney(sumCents(incomes))}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Adicionar entrada"
            className="-my-1 -mr-2 size-9 rounded-[11px] text-primary hover:bg-primary-soft hover:text-primary"
            onClick={() => setEntry({ entity: "income", kind: "fixed" })}
          >
            <Plus className="size-5" />
          </Button>
        </div>
        {sorted.length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-input px-4 py-7 text-center">
            <h3 className="font-display text-[1.0625rem] font-semibold">Nenhuma entrada</h3>
            <p className="mt-1 mb-3.5 text-[.9375rem] text-muted-foreground">Salário e o que mais cai no mês.</p>
            <Button className={BTN} onClick={() => setEntry({ entity: "income", kind: "fixed" })}>
              + Adicionar entrada
            </Button>
          </div>
        ) : (
          <div className="rounded-[14px] border border-border bg-card px-4 py-0.5">
            {sorted.map((income) => (
              <IncomeRow
                key={income.id}
                income={income}
                onEdit={() => setEntry({ entity: "income", kind: income.kind, item: income })}
              />
            ))}
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center gap-3 rounded-[14px] bg-primary-soft px-4 py-3.5">
        <div className="flex-1">
          <div className="text-sm text-muted-foreground">Meta de poupança</div>
          <div className="font-display text-xl leading-[1.2] font-bold tabular-nums">
            {formatMoney(summary.savings_goal_cents)}
          </div>
        </div>
        <Button
          variant="outline"
          aria-label="Editar meta de poupança"
          className={cn(BTN, "h-[34px] border-input bg-card px-2.5 text-sm dark:bg-card")}
          onClick={() => setEditingGoal(true)}
        >
          Editar
        </Button>
      </div>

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
    </section>
  )
}

/** Botão do protótipo (`.btn`): 40px, cantos de 11px. */
const BTN = "h-10 rounded-[11px] px-3.5 text-[.9375rem] font-medium"

/** O cartão de gradiente: quanto ainda dá pra gastar, com os centavos menores, e o por dia. */
function Hero({ month, remaining, empty, daysLeft }: { month: string; remaining: number; empty: boolean; daysLeft?: number }) {
  const [whole, cents] = splitCents(remaining)
  return (
    <div
      className={cn(
        "mt-2 rounded-2xl px-5 pt-5 pb-[18px] lg:px-7 lg:pt-6 lg:pb-[22px]",
        empty ? "bg-secondary text-muted-foreground" : "bg-brand text-white shadow-(--hero-shadow)",
      )}
    >
      <div className={cn("text-[.9375rem]", !empty && "text-white/82")}>Ainda dá pra gastar em {monthName(month)}</div>
      <div
        aria-label={formatMoney(remaining)}
        className={cn(
          "mt-1.5 font-display text-[clamp(2.5rem,12vw,3.75rem)] leading-none font-bold tracking-[-0.035em] tabular-nums lg:text-[3.5rem]",
          empty && "text-muted-foreground/50",
        )}
      >
        {whole}
        <span className={cn("text-[.5em] tracking-[-0.01em]", !empty && "text-white/78")}>{cents}</span>
      </div>
      <HeroSub remaining={remaining} empty={empty} daysLeft={daysLeft} />
    </div>
  )
}

function HeroSub({ remaining, empty, daysLeft }: { remaining: number; empty: boolean; daysLeft?: number }) {
  let text: ReactNode = null
  if (empty)
    text = "Sem entradas nem meta neste mês. Comece pelo salário: o limite aparece assim que houver entrada."
  else if (remaining <= 0)
    text = (
      <>
        O limite do mês já foi passado em <b className="font-semibold text-white tabular-nums">{formatMoney(Math.abs(remaining))}</b>.
      </>
    )
  else if (daysLeft)
    text = (
      <>
        Dá <b className="font-semibold text-white tabular-nums">{formatMoney(Math.floor(remaining / daysLeft))}</b> por dia
        nos {daysLeft} dias que faltam.
      </>
    )
  if (!text) return null
  return <div className={cn("mt-3 text-[.9375rem]", !empty && "text-white/82")}>{text}</div>
}

/** A conta do mês (ADR 0013), recolhível: de onde sai o Limite, o Restante e o planejado à parte. */
function MonthAccount({ summary, hasVariable }: { summary: Schemas["MonthSummary"]; hasVariable: boolean }) {
  const wide = useMediaQuery("(min-width: 1024px)")
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? wide
  const panelId = useId()
  return (
    <div className="mt-7">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setChoice(!open)}
        className="flex w-full items-center gap-2.5 rounded-[14px] border border-border bg-card px-4 py-3.5 text-left transition-colors hover:border-input"
      >
        <ChevronDown
          aria-hidden
          className={cn("size-[18px] flex-none text-muted-foreground transition-transform duration-[220ms] ease-(--ease-out)", !open && "-rotate-90")}
        />
        <span className="font-semibold">A conta do mês</span>
        <span className="ml-auto text-sm text-muted-foreground tabular-nums">Limite {formatMoney(summary.limit_cents)}</span>
      </button>
      <Collapse id={panelId} open={open}>
        <ul className="px-4 pt-1.5 pb-1 text-[.9375rem]">
          <Line label="Entradas fixas" value={summary.fixed_income_cents} />
          <Line label="− Meta de poupança" value={summary.savings_goal_cents} />
          {hasVariable && <Line label="+ Variáveis liberadas" value={summary.released_cents} />}
          <Line label="Limite" value={summary.limit_cents} total />
          <Line label="− Gasto no mês" value={summary.spent_cents} />
          <Line label="Restante" value={summary.remaining_cents} total className="[&>span:last-child]:text-primary" />
          {summary.planned_cents !== 0 && (
            <Line
              label="Planejado (fora do limite)"
              value={summary.planned_cents}
              className="mt-1.5 border-t border-dashed border-border pt-2.5"
            />
          )}
        </ul>
      </Collapse>
    </div>
  )
}

/** Painel que abre e fecha animando a altura (protótipo: `.panel`); fechado, fica inerte. */
export function Collapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-[260ms] ease-(--ease-out)",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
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
    <li
      className={cn(
        "flex justify-between gap-3 py-[7px]",
        total && "mt-1 border-t border-border pt-2.5 font-semibold",
        className,
      )}
    >
      <span className={total ? undefined : "text-muted-foreground"}>{label}</span>
      <span className="tabular-nums">{formatMoney(value)}</span>
    </li>
  )
}

type Income = Schemas["Income"]

/** Linha da entrada: o nome, a tag Fixa/Variável com o desde ou a data e o quanto vai pro limite. */
function IncomeRow({ income, onEdit }: { income: Income; onEdit: () => void }) {
  const fixed = income.kind === "fixed"
  return (
    <button
      type="button"
      aria-label={`Editar ${income.name}`}
      onClick={onEdit}
      className="flex w-full items-center gap-3 py-3 text-left [&+&]:border-t [&+&]:border-border"
    >
      <span className="min-w-0 flex-1">
        <span className="block">{income.name}</span>
        <span className="block text-[.8125rem] text-muted-foreground">
          <span className="mr-1.5 inline-block rounded-md border border-border px-1.5 py-px align-[1px] text-[11px] font-semibold tracking-[.04em] uppercase">
            {fixed ? "Fixa" : "Variável"}
          </span>
          {fixed
            ? income.start_month && `desde ${monthShort(income.start_month)}`
            : `${income.date ? formatDay(income.date) : ""} · ${formatMoney(income.released_cents)} pro limite`}
        </span>
      </span>
      <span className="tabular-nums">{formatMoney(income.amount_cents)}</span>
    </button>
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
        <DialogContent className={SHEET} showCloseButton={false}>
          <Grabber />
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
    <form onSubmit={submit}>
      <DialogHeader className="gap-1">
        <DialogTitle className="font-display text-xl leading-tight font-semibold">Meta de poupança</DialogTitle>
        <DialogDescription>
          Vale de {monthLabel(month)} em diante, até você mudar de novo.
        </DialogDescription>
      </DialogHeader>
      <Field label="Guardar por mês">
        {(id) => (
          <MoneyInput id={id} value={amount} onChange={setAmount} big />
        )}
      </Field>
      <div className="mt-4 flex justify-between rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm">
        <span className="text-muted-foreground">Limite de gastos em {monthLabel(month)}</span>
        <span className="font-semibold tabular-nums">
          {formatMoney(summary.fixed_income_cents + summary.released_cents - goal)}
        </span>
      </div>
      <DialogFooter className="m-0 mt-6 flex-row gap-2.5 border-t-0 bg-transparent p-0">
        <Button type="button" variant="outline" className={cn(BTN, "h-12 flex-1 dark:bg-card")} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" className={cn(BTN, "h-12 flex-1")}>
          Salvar meta
        </Button>
      </DialogFooter>
    </form>
  )
}
