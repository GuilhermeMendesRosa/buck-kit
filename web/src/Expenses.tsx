import { ChevronDown, Plus, Search } from "lucide-react"
import { useId, useState, type ReactNode } from "react"

import type { Api, Schemas } from "@/api/client"
import { Collapse } from "@/Balance"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EntryDialog, SEG_LIST, SEG_TRIGGER, type EntryTarget } from "@/EntryDialog"
import { KindDot, LimitRuler } from "@/LimitRuler"
import {
  cn,
  EXPENSE_KINDS,
  formatDay,
  formatMoney,
  kindTotals,
  monthCents,
  monthShort,
  sumCents,
  type ExpenseKind,
} from "@/lib/utils"

type Expense = Schemas["ExpenseInMonth"]

type KindView = { label: string; plural: string; empty: string; when: string }

const KINDS: Record<ExpenseKind, KindView> = {
  recurring: { label: "Recorrente", plural: "Recorrentes", empty: "Nenhum gasto recorrente", when: "Desde" },
  installment: { label: "Parcelamento", plural: "Parcelamentos", empty: "Nenhum parcelamento", when: "Parcela" },
  one_off: { label: "Pontual", plural: "Pontuais", empty: "Nenhum gasto pontual", when: "Data" },
  estimate: { label: "Estimativa", plural: "Estimativas", empty: "Nenhuma estimativa", when: "Desde" },
}

const PAYMENT: Record<Schemas["Payment"], string> = { credit: "Crédito", debit: "Débito" }

type GroupBy = "kind" | "category"
type Filters = { category: string; payment: "all" | Schemas["Payment"]; query: string }

const NO_FILTERS: Filters = { category: "all", payment: "all", query: "" }

const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 0 })

/** Sem acento e em minúsculas, para a busca por nome. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
}

function isFiltered(filters: Filters): boolean {
  return filters.category !== "all" || filters.payment !== "all" || filters.query.trim() !== ""
}

/** Os gastos que passam nos filtros, do maior para o menor valor. */
function applyFilters(items: Expense[], filters: Filters): Expense[] {
  const query = fold(filters.query.trim())
  return items
    .filter(
      (item) =>
        (filters.category === "all" || String(item.category_id) === filters.category) &&
        (filters.payment === "all" || item.payment === filters.payment) &&
        fold(item.name).includes(query),
    )
    .sort((a, b) => monthCents(b) - monthCents(a))
}

const count = (n: number) => `${n} ${n === 1 ? "gasto" : "gastos"}`

type Group = {
  key: string
  title: string
  lead: ReactNode
  meta: string
  share?: number
  items: Expense[]
  kind?: ExpenseKind
}

type Category = Schemas["Category"]

/** Um grupo por tipo, na ordem da régua; com filtro, só os tipos que têm resultado. */
function kindGroups(shown: Expense[], filtered: boolean): Group[] {
  return EXPENSE_KINDS.map((kind) => {
    const items = shown.filter((item) => item.kind === kind)
    return { key: `kind:${kind}`, title: KINDS[kind].plural, lead: <KindDot kind={kind} />, meta: count(items.length), items, kind }
  }).filter((group) => !filtered || group.items.length > 0)
}

/** Um grupo por categoria, do maior total para o menor, com a fatia de cada uma no gasto do mês. */
function categoryGroups(shown: Expense[], categories: Category[]): Group[] {
  const spent = Math.max(1, sumCents(shown.filter((item) => !item.planned && monthCents(item) > 0)))
  const ids = [...new Set(shown.map((item) => item.category_id))]
  return ids
    .map((id) => {
      const category = categories.find((c) => c.id === id)
      const items = shown.filter((item) => item.category_id === id)
      const share = Math.max(0, sumCents(items.filter((item) => !item.planned))) / spent
      return {
        key: `cat:${id}`,
        title: category?.name ?? "Sem categoria",
        lead: <Tile>{category?.emoji || "❔"}</Tile>,
        meta: `${count(items.length)} · ${percent.format(share)} do gasto`,
        share,
        items,
      }
    })
    .sort((a, b) => sumCents(b.items) - sumCents(a.items))
}

/** Preferência salva no aparelho; sem localStorage (ou com lixo nele), o padrão. */
function stored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

/** Marca e contexto da linha: agrupado por Tipo, a categoria; por Categoria, o tipo. */
function rowLabels(item: Expense, groupBy: GroupBy, categories: Category[]): { mark: ReactNode; context: string } {
  if (groupBy === "category") return { mark: <KindMark kind={item.kind} />, context: KINDS[item.kind].label }
  const category = categories.find((c) => c.id === item.category_id)
  return { mark: <Tile>{category?.emoji || "❔"}</Tile>, context: category?.name ?? "Sem categoria" }
}

type ExpensesProps = {
  api: Api
  month: string
  view: Schemas["MonthView"]
  categories: Category[]
  /** Ao lado do Balanço, que já mostra a régua e os totais: sem o resumo de topo. */
  unified?: boolean
}

export function Expenses({ api, month, view, categories, unified }: ExpensesProps) {
  const [entry, setEntry] = useState<EntryTarget | null>(null)
  const [filters, setFilters] = useState(NO_FILTERS)
  const [groupBy, setGroupBy] = useState<GroupBy>(() => (stored<string>("bk-group", "kind") === "category" ? "category" : "kind"))
  const [closed, setClosed] = useState<string[]>(() => stored<string[]>("bk-closed", []))
  const filtered = isFiltered(filters)
  const clear = () => setFilters(NO_FILTERS)
  const shown = applyFilters(view.expenses, filters)
  const add = (kind: ExpenseKind) => setEntry({ entity: "expense", kind })
  const edit = (item: Expense) => setEntry({ entity: "expense", kind: item.kind, item })
  const groups = groupBy === "kind" ? kindGroups(shown, filtered) : categoryGroups(shown, categories)
  const anyOpen = groups.some((group) => !closed.includes(group.key))

  function saveClosed(next: string[]) {
    setClosed(next)
    localStorage.setItem("bk-closed", JSON.stringify(next))
  }

  function toggle(key: string) {
    saveClosed(closed.includes(key) ? closed.filter((k) => k !== key) : [...closed, key])
  }

  function toggleAll() {
    const keys = groups.map((group) => group.key)
    saveClosed(anyOpen ? [...new Set([...closed, ...keys])] : closed.filter((key) => !keys.includes(key)))
  }

  function changeGroupBy(next: string) {
    setGroupBy(next as GroupBy)
    localStorage.setItem("bk-group", JSON.stringify(next))
  }

  return (
    <section aria-label="Gastos">
      {!unified && <Summary view={view} />}

      <Toolbar
        filters={filters}
        onChange={setFilters}
        categories={categories}
        expenses={view.expenses}
        unified={unified}
        onAdd={() => add("one_off")}
      />

      {filtered && (
        <div className="mt-3.5 flex items-center justify-between text-[.9375rem] font-medium text-primary">
          <span className="flex items-center gap-1">
            Total filtrado
            <Button variant="ghost" className={GHOST} onClick={clear}>
              Limpar
            </Button>
          </span>
          <span className="tabular-nums">{formatMoney(sumCents(shown))}</span>
        </div>
      )}

      <div className="mt-[22px] flex items-center justify-between gap-2">
        <div className="flex items-center">
          <span className="mr-1.5 hidden text-[.8125rem] text-muted-foreground sm:inline">
            Agrupar por
          </span>
          <Tabs value={groupBy} onValueChange={changeGroupBy}>
            <TabsList aria-label="Agrupar por" className={SEG_LIST}>
              <TabsTrigger value="kind" className={SEG_TRIGGER}>
                Tipo
              </TabsTrigger>
              <TabsTrigger value="category" className={SEG_TRIGGER}>
                Categoria
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        {groups.length > 0 && (
          <Button variant="ghost" className={GHOST} onClick={toggleAll}>
            {anyOpen ? "Recolher tudo" : "Expandir tudo"}
          </Button>
        )}
      </div>

      {groups.length === 0 ? (
        <div className="mt-3.5 rounded-[14px] border border-dashed border-input px-4 py-7 text-center">
          <h3 className="font-display text-[1.0625rem] font-semibold">Nenhum gasto com esses filtros</h3>
          <p className="mt-1 mb-3.5 text-[.9375rem] text-muted-foreground">Tente outro nome ou limpe os filtros.</p>
          <Button variant="outline" className="h-10 rounded-[11px] border-input bg-card px-3.5 text-[.9375rem] dark:bg-card" onClick={clear}>
            Limpar Filtros
          </Button>
        </div>
      ) : (
        <div className="mt-3.5 flex flex-col gap-3">
          {groups.map((group) => (
            <ExpenseGroup
              key={group.key}
              group={group}
              open={!closed.includes(group.key)}
              onToggle={() => toggle(group.key)}
              onAdd={group.kind && (() => add(group.kind as ExpenseKind))}
              row={(item) => (
                <ExpenseRow key={item.id} item={item} {...rowLabels(item, groupBy, categories)} onEdit={() => edit(item)} />
              )}
            />
          ))}
        </div>
      )}

      <EntryDialog
        api={api}
        month={month}
        target={entry}
        categories={categories}
        onClose={() => setEntry(null)}
      />
    </section>
  )
}

/** Resumo de topo no celular e no tablet: o gasto do mês, o limite, o planejado e a régua fina. */
function Summary({ view }: { view: Schemas["MonthView"] }) {
  const { spent_cents, limit_cents, planned_cents } = view.summary
  return (
    <div className="lg:hidden">
      <div className="flex flex-wrap items-baseline gap-2 pt-2">
        <span className="font-display text-[1.75rem] leading-none font-bold tracking-[-0.03em] tabular-nums">
          {formatMoney(spent_cents)}
        </span>
        <span className="text-[.9375rem] text-muted-foreground">
          de {formatMoney(limit_cents)}
          {planned_cents !== 0 && ` · + ${formatMoney(planned_cents)} planejado`}
        </span>
      </div>
      <div className="mt-3">
        <LimitRuler totals={kindTotals(view.expenses.filter((expense) => !expense.planned))} limitCents={limit_cents} thin />
      </div>
    </div>
  )
}

type ToolbarProps = {
  filters: Filters
  onChange: (filters: Filters) => void
  categories: Category[]
  expenses: Expense[]
  unified?: boolean
  onAdd: () => void
}

/** Busca, categoria (só as do mês, mais a escolhida), pagamento e, na tela larga, o "+ Novo gasto". */
function Toolbar({ filters, onChange, categories, expenses, unified, onAdd }: ToolbarProps) {
  const monthCategories = categories
    .filter(
      (category) =>
        String(category.id) === filters.category || expenses.some((expense) => expense.category_id === category.id),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
  return (
    <div className={cn("mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap", unified && "mt-0")}>
      <div className="relative sm:flex-[1_1_260px]">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Buscar gasto"
          placeholder="Buscar gasto…"
          autoComplete="off"
          spellCheck={false}
          value={filters.query}
          onChange={(event) => onChange({ ...filters, query: event.target.value })}
          className="h-11 rounded-xl border-input bg-card pr-3 pl-[38px] text-base placeholder:text-muted-foreground focus-visible:border-transparent focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-ring md:text-base dark:bg-card"
        />
      </div>
      <div className="flex items-center gap-2 sm:flex-[1_1_360px]">
        <Select value={filters.category} onValueChange={(category) => onChange({ ...filters, category })}>
          <SelectTrigger
            aria-label="Filtrar por categoria"
            className={cn(
              "min-w-[7.25rem] flex-1 rounded-[11px] border-input bg-card pr-2.5 pl-3 text-sm data-[size=default]:h-10 dark:bg-card dark:hover:bg-card",
              filters.category !== "all" && "border-primary font-medium text-primary",
            )}
          >
            <SelectValue>{filters.category === "all" ? "Categoria" : undefined}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as categorias</SelectItem>
            {monthCategories.map((category) => (
              <SelectItem key={category.id} value={String(category.id)}>
                {category.emoji} {category.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tabs
          value={filters.payment}
          onValueChange={(payment) => onChange({ ...filters, payment: payment as Filters["payment"] })}
        >
          <TabsList aria-label="Pagamento" className={SEG_LIST}>
            {(
              [
                ["all", "Todos"],
                ["credit", "Crédito"],
                ["debit", "Débito"],
              ] as const
            ).map(([value, label]) => (
              <TabsTrigger key={value} value={value} className={cn(SEG_TRIGGER, "px-[9px]")}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <Button className="hidden h-10 rounded-[11px] px-3.5 text-[.9375rem] lg:inline-flex" onClick={onAdd}>
        + Novo gasto
      </Button>
    </div>
  )
}

/** Botão discreto em roxo do protótipo (`.btn.ghost.sm`). */
const GHOST = "h-[34px] rounded-[11px] px-2.5 text-sm font-medium text-primary hover:bg-primary-soft hover:text-primary"

function Tile({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="grid size-9 flex-none place-items-center rounded-[10px] bg-surface-2 text-lg leading-none">
      {children}
    </span>
  )
}

function KindMark({ kind }: { kind: ExpenseKind }) {
  return (
    <span className="grid size-9 place-items-center">
      <KindDot kind={kind} />
    </span>
  )
}

type ExpenseGroupProps = {
  group: Group
  open: boolean
  onToggle: () => void
  onAdd?: () => void
  row: (item: Expense) => ReactNode
}

/** Um grupo recolhível: cabeçalho com total e "+", e as linhas (com as colunas na tela larga). */
function ExpenseGroup({ group, open, onToggle, onAdd, row }: ExpenseGroupProps) {
  const titleId = useId()
  const bodyId = useId()
  const { kind, items } = group
  const regular = items.filter((item) => !item.planned)
  const planned = items.filter((item) => item.planned)
  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "overflow-hidden rounded-[14px] border border-border bg-card",
        kind === "estimate" && "border-dashed border-est",
      )}
    >
      <div className="flex items-stretch">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="group/toggle flex min-w-0 flex-1 items-center gap-2.5 py-3.5 pr-1.5 pl-3.5 text-left"
        >
          <ChevronDown
            aria-hidden
            className={cn(
              "mr-0.5 size-[18px] flex-none text-muted-foreground transition-transform duration-[220ms] ease-(--ease-out)",
              !open && "-rotate-90",
            )}
          />
          {group.lead}
          <span className="min-w-0 flex-1">
            <span
              id={titleId}
              className="block font-display text-[1.0625rem] leading-[1.2] font-semibold tracking-[-0.015em] transition-colors group-hover/toggle:text-primary"
            >
              {group.title}
            </span>
            <span className="mt-0.5 block text-[.8125rem] text-muted-foreground">{group.meta}</span>
            {group.share !== undefined && (
              <span aria-hidden className="mt-[7px] block h-1 max-w-40 overflow-hidden rounded bg-track">
                <i className="block h-full rounded bg-primary" style={{ width: `${Math.max(2, group.share * 100)}%` }} />
              </span>
            )}
          </span>
          <span className="font-semibold whitespace-nowrap tabular-nums">{formatMoney(sumCents(items))}</span>
        </button>
        {onAdd && kind && (
          <button
            type="button"
            aria-label={`Adicionar ${KINDS[kind].label.toLowerCase()}`}
            onClick={onAdd}
            className="grid w-12 flex-none place-items-center text-muted-foreground transition-colors hover:bg-surface-2 hover:text-primary"
          >
            <Plus aria-hidden className="size-5" />
          </button>
        )}
      </div>
      <Collapse id={bodyId} open={open}>
        {items.length === 0 && kind ? (
          <p className="px-3.5 pt-3 pb-2.5 text-[.8125rem] text-muted-foreground">{KINDS[kind].empty} neste mês.</p>
        ) : (
          <>
            {kind === "estimate" && (
              <p className="px-3.5 pt-2.5 pb-2.5 text-[.8125rem] text-muted-foreground">
                Previsões que já contam no gasto do mês, até você encerrar.
              </p>
            )}
            <div
              aria-hidden
              className="hidden grid-cols-[36px_minmax(0,1fr)_96px_150px_130px] gap-3 border-t border-border px-3.5 py-2 text-xs font-semibold tracking-[.04em] text-muted-foreground uppercase lg:grid"
            >
              <span />
              <span>Nome</span>
              <span>Pagamento</span>
              <span>{kind ? KINDS[kind].when : "Quando"}</span>
              <span className="text-right">Valor</span>
            </div>
            <ul className="border-t border-border pb-1 lg:border-t-0">{regular.map(row)}</ul>
            {planned.length > 0 && (
              <>
                <div className="flex justify-between border-t border-border px-3.5 pt-2.5 pb-3 text-sm text-muted-foreground">
                  <span>No limite</span>
                  <b className="font-semibold text-foreground tabular-nums">{formatMoney(sumCents(regular))}</b>
                </div>
                <div className="flex justify-between border-t border-dashed border-border px-3.5 pt-3 pb-1.5 text-xs font-semibold tracking-[.05em] text-muted-foreground uppercase">
                  <span>Planejado (fora do limite)</span>
                  <span className="tabular-nums">{formatMoney(sumCents(planned))}</span>
                </div>
                <ul className="pb-1">{planned.map(row)}</ul>
              </>
            )}
          </>
        )}
      </Collapse>
    </section>
  )
}

/** "03/12", "2 de 4" ou "desde Jan/25". */
function when(item: Expense): string {
  if (item.date) return formatDay(item.date)
  if (item.installment) return `${item.installment.number} de ${item.installment.total}`
  return item.start_month ? `desde ${monthShort(item.start_month)}` : ""
}

function prepaidLabel(count: number): string {
  return `+${count} ${count === 1 ? "antecipada" : "antecipadas"}`
}

type ExpenseRowProps = { item: Expense; mark: ReactNode; context: string; onEdit: () => void }

/** A linha do gasto: no celular, o detalhe embaixo do nome; na tela larga, em colunas. */
function ExpenseRow({ item, mark, context, onEdit }: ExpenseRowProps) {
  const cents = monthCents(item)
  const pre = item.prepayment ? ` · ${prepaidLabel(item.prepayment.count)}` : ""
  return (
    <li className="[&+&>button]:shadow-[inset_0_1px_0_color-mix(in_oklab,var(--border)_70%,transparent)]">
      <button
        type="button"
        aria-label={`Editar ${item.name}`}
        onClick={onEdit}
        className="grid w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 px-3.5 py-[11px] text-left transition-colors duration-100 hover:bg-surface-2 lg:grid-cols-[36px_minmax(0,1fr)_96px_150px_130px] lg:py-[9px]"
      >
        {mark}
        <span className="min-w-0">
          <span className="block truncate">{item.name}</span>
          <span className="mt-px flex min-w-0 items-center gap-2 text-[.8125rem] text-muted-foreground lg:hidden">
            {item.installment && <InstallmentTrack {...item.installment} />}
            <span className="truncate">
              {when(item)}
              {pre} · {PAYMENT[item.payment].toLowerCase()} · {context}
            </span>
          </span>
        </span>
        <span className="hidden truncate text-[.9375rem] lg:block">{PAYMENT[item.payment]}</span>
        {item.installment ? (
          <span className="hidden items-center gap-2 overflow-hidden text-[.9375rem] whitespace-nowrap lg:flex">
            <InstallmentTrack {...item.installment} />
            {when(item)}
          </span>
        ) : (
          <span className="hidden truncate text-[.9375rem] text-muted-foreground lg:block">{when(item)}</span>
        )}
        <span className={cn("text-right whitespace-nowrap tabular-nums", cents < 0 && "text-positive")}>
          {formatMoney(cents)}
          {item.prepayment && (
            <small className="block text-xs text-muted-foreground">{formatMoney(item.amount_cents)} + antecipação</small>
          )}
          {item.kind === "estimate" && <small className="block text-xs text-muted-foreground">previsto</small>}
        </span>
      </button>
    </li>
  )
}

/** Quadradinhos das parcelas: pagas (com a do mês) na cor do tipo, antecipadas (as últimas) hachuradas. */
function InstallmentTrack({ number, total, prepaid }: Schemas["InstallmentNumber"]) {
  return (
    <span aria-hidden className="inline-flex flex-none gap-[2px]">
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={cn("block size-1.5 rounded-[2px]", squareColor(i, number, total - prepaid))} />
      ))}
    </span>
  )
}

const PREPAID_SQUARE =
  "bg-[repeating-linear-gradient(-45deg,var(--color-par)_0_1.5px,transparent_1.5px_3px)] shadow-[inset_0_0_0_1px_var(--par)]"

function squareColor(i: number, number: number, firstPrepaid: number): string {
  if (i < number) return "bg-par"
  return i >= firstPrepaid ? PREPAID_SQUARE : "bg-track"
}
