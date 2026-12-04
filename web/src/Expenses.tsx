import { useState } from "react"

import type { Api, Schemas } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { EntryDialog, type EntryTarget } from "@/EntryDialog"
import { KindDot, LimitRuler } from "@/LimitRuler"
import {
  cn,
  formatDay,
  formatMoney,
  kindTotals,
  monthCents,
  monthLabel,
  sumCents,
  type ExpenseKind,
} from "@/lib/utils"

type Expense = Schemas["ExpenseInMonth"]
type Column = "Pagamento" | "Desde" | "Parcela" | "Data"

type KindView = {
  tab: string
  short: string
  /** As duas colunas do meio, na ordem do mockup. */
  columns: [Column, Column]
  valueHead: string
  footer: string
  empty: string
  border: string
}

const KINDS: [ExpenseKind, KindView][] = [
  [
    "recurring",
    {
      tab: "Recorrente",
      short: "Recorr.",
      columns: ["Pagamento", "Desde"],
      valueHead: "Valor",
      footer: "Total recorrente",
      empty: "Nenhum gasto recorrente neste mês",
      border: "border-t-rec",
    },
  ],
  [
    "installment",
    {
      tab: "Parcelamento",
      short: "Parcelas",
      columns: ["Parcela", "Pagamento"],
      valueHead: "Valor da parcela",
      footer: "Total parcelado no mês",
      empty: "Nenhum parcelamento neste mês",
      border: "border-t-par",
    },
  ],
  [
    "one_off",
    {
      tab: "Pontual",
      short: "Pontual",
      columns: ["Data", "Pagamento"],
      valueHead: "Valor",
      footer: "Total pontual",
      empty: "Nenhum gasto pontual neste mês",
      border: "border-t-pon",
    },
  ],
  [
    "estimate",
    {
      tab: "Estimativas",
      short: "Estimat.",
      columns: ["Pagamento", "Desde"],
      valueHead: "Valor previsto",
      footer: "Total estimado",
      empty: "Nenhuma estimativa neste mês",
      border: "border-t-est",
    },
  ],
]

const PAYMENT: Record<Schemas["Payment"], string> = { credit: "Crédito", debit: "Débito" }

type Sort = "category" | "amount" | "name"
type Filters = { category: string; payment: "all" | Schemas["Payment"]; query: string }

const NO_FILTERS: Filters = { category: "all", payment: "all", query: "" }
const SORTS: Record<Sort, string> = { category: "Categoria", amount: "Valor (maior primeiro)", name: "Nome (A–Z)" }

/** Sem acento e em minúsculas, para a busca por nome. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
}

/** Nome da categoria A–Z; gasto de categoria desconhecida vai para o fim. */
function byCategoryName(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0
  if (a === undefined) return 1
  if (b === undefined) return -1
  return a.localeCompare(b, "pt-BR")
}

/** Os gastos que passam nos filtros, na ordem escolhida (por categoria, empata pelo maior valor). */
function filterAndSort(items: Expense[], filters: Filters, sort: Sort, categories: Schemas["Category"][]): Expense[] {
  const query = fold(filters.query)
  const categoryName = (item: Expense) => categories.find((category) => category.id === item.category_id)?.name
  const byAmount = (a: Expense, b: Expense) => monthCents(b) - monthCents(a)
  const compare = {
    category: (a: Expense, b: Expense) => byCategoryName(categoryName(a), categoryName(b)) || byAmount(a, b),
    amount: byAmount,
    name: (a: Expense, b: Expense) => a.name.localeCompare(b.name, "pt-BR"),
  }[sort]
  return items
    .filter(
      (item) =>
        (filters.category === "all" || String(item.category_id) === filters.category) &&
        (filters.payment === "all" || item.payment === filters.payment) &&
        fold(item.name).includes(query),
    )
    .sort(compare)
}

type ExpensesProps = {
  api: Api
  month: string
  view: Schemas["MonthView"]
  categories: Schemas["Category"][]
  /** Ao lado do Balanço, que já mostra a régua e os totais: sem o cabeçalho "Gasto no mês". */
  unified?: boolean
}

export function Expenses({ api, month, view, categories, unified }: ExpensesProps) {
  const [tab, setTab] = useState<ExpenseKind>("recurring")
  const [entry, setEntry] = useState<EntryTarget | null>(null)
  const [filters, setFilters] = useState(NO_FILTERS)
  const [sort, setSort] = useState<Sort>("category")
  const filtered = filters.category !== "all" || filters.payment !== "all" || filters.query !== ""
  const clear = () => setFilters(NO_FILTERS)
  const shown = filterAndSort(view.expenses, filters, sort, categories)
  const monthCategories = categories
    .filter(
      (category) =>
        String(category.id) === filters.category || view.expenses.some((expense) => expense.category_id === category.id),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
  const rulerTotals = kindTotals(view.expenses.filter((expense) => !expense.planned))
  const { spent_cents, limit_cents, planned_cents } = view.summary
  const emoji = (id: number) => categories.find((category) => category.id === id)?.emoji || "❔"
  const newLabel = tab === "estimate" ? "+ Nova estimativa" : "+ Novo gasto"
  const add = () => setEntry({ entity: "expense", kind: tab })
  const edit = (item: Expense) => setEntry({ entity: "expense", kind: item.kind, item })

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      {!unified && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="hidden text-sm text-muted-foreground sm:block">Gasto no mês</div>
            <div className="font-display text-2xl font-bold tabular-nums sm:text-4xl">
              {formatMoney(spent_cents)}{" "}
              <span className="text-sm font-medium text-muted-foreground sm:text-lg">
                de {formatMoney(limit_cents)}
              </span>
            </div>
            {planned_cents !== 0 && (
              <div className="text-xs text-muted-foreground sm:text-sm">
                + {formatMoney(planned_cents)} planejado (fora do limite)
              </div>
            )}
          </div>
          <LimitRuler totals={rulerTotals} limitCents={limit_cents} className="h-2.5 sm:h-3 sm:w-[380px]" />
        </div>
      )}

      <Tabs value={tab} onValueChange={(value) => setTab(value as ExpenseKind)} className="gap-4 sm:gap-6">
        <div className="flex items-center justify-between">
          <TabsList className="h-11 w-full border border-border bg-card sm:h-10 sm:w-auto">
            {KINDS.map(([kind, { tab: label, short }]) => (
              <TabsTrigger
                key={kind}
                value={kind}
                aria-label={label}
                className="flex-col gap-0.5 px-0 text-xs data-active:bg-secondary data-active:font-semibold data-active:text-primary data-active:shadow-none sm:flex-row sm:gap-2 sm:px-3 sm:text-sm"
              >
                <KindDot kind={kind} />
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          <Button className="hidden sm:inline-flex" onClick={add}>
            {newLabel}
          </Button>
        </div>

        <FilterBar
          filters={filters}
          onFilters={setFilters}
          sort={sort}
          onSort={setSort}
          categories={monthCategories}
          filtered={filtered}
          onClear={clear}
        />

        {KINDS.map(([kind, kindView]) => (
          <TabsContent key={kind} value={kind}>
            <KindPanel
              kind={kind}
              view={kindView}
              items={shown.filter((expense) => expense.kind === kind)}
              hasAny={view.expenses.some((expense) => expense.kind === kind)}
              filtered={filtered}
              onClear={clear}
              emoji={emoji}
              onAdd={add}
              newLabel={newLabel}
              onEdit={edit}
            />
          </TabsContent>
        ))}
      </Tabs>

      <Button
        className="fixed right-5 bottom-[calc(5rem+env(safe-area-inset-bottom))] h-12 rounded-full px-5 shadow-[0_10px_24px_-6px_rgb(119_56_178/0.45)] sm:hidden"
        onClick={add}
      >
        {newLabel}
      </Button>

      <EntryDialog
        api={api}
        month={month}
        target={entry}
        categories={categories}
        onClose={() => setEntry(null)}
      />
    </div>
  )
}

const ACTIVE_FILTER = "border-primary font-medium text-primary"

/** Busca, categoria e pagamento filtram; "Ordenar" não conta como filtro. */
function FilterBar({
  filters,
  onFilters,
  sort,
  onSort,
  categories,
  filtered,
  onClear,
}: {
  filters: Filters
  onFilters: (filters: Filters) => void
  sort: Sort
  onSort: (sort: Sort) => void
  categories: Schemas["Category"][]
  filtered: boolean
  onClear: () => void
}) {
  const trigger = "h-9 w-full px-2 text-xs sm:px-3 sm:text-sm"
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Input
        aria-label="Buscar gasto"
        placeholder="Buscar gasto"
        value={filters.query}
        onChange={(event) => onFilters({ ...filters, query: event.target.value })}
        className={cn("h-10 sm:h-9 sm:min-w-48 sm:flex-1", filters.query && "border-primary")}
      />
      <div className="grid grid-cols-3 gap-2 sm:flex">
        <Select value={filters.category} onValueChange={(category) => onFilters({ ...filters, category })}>
          <SelectTrigger
            aria-label="Filtrar por categoria"
            className={cn(trigger, "sm:w-48", filters.category !== "all" && ACTIVE_FILTER)}
          >
            <SelectValue>
              {filters.category === "all" ? <ShortLabel short="Categoria" long="Todas as categorias" /> : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas as categorias</SelectItem>
            {categories.map((category) => (
              <SelectItem key={category.id} value={String(category.id)}>
                {category.emoji} {category.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={filters.payment}
          onValueChange={(payment) => onFilters({ ...filters, payment: payment as Filters["payment"] })}
        >
          <SelectTrigger
            aria-label="Filtrar por pagamento"
            className={cn(trigger, "sm:w-40", filters.payment !== "all" && ACTIVE_FILTER)}
          >
            <SelectValue>
              {filters.payment === "all" ? <ShortLabel short="Pagamento" long="Crédito e débito" /> : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Crédito e débito</SelectItem>
            <SelectItem value="credit">Crédito</SelectItem>
            <SelectItem value="debit">Débito</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={(value) => onSort(value as Sort)}>
          <SelectTrigger aria-label="Ordenar por" className={cn(trigger, "sm:w-48")}>
            <SelectValue>
              <span className="sm:hidden">↕ {SORTS[sort]}</span>
              <span className="hidden sm:inline">
                <span className="text-muted-foreground">Ordenar:</span> {SORTS[sort]}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {Object.entries(SORTS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {filtered && (
        <Button variant="link" className="hidden sm:inline-flex" onClick={onClear}>
          Limpar filtros
        </Button>
      )}
    </div>
  )
}

/** Rótulo curto no celular, longo a partir do tablet. */
function ShortLabel({ short, long }: { short: string; long: string }) {
  return (
    <>
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{long}</span>
    </>
  )
}

type KindPanelProps = {
  kind: ExpenseKind
  view: KindView
  items: Expense[]
  /** A aba tem gastos no mês, antes dos filtros. */
  hasAny: boolean
  filtered: boolean
  onClear: () => void
  emoji: (categoryId: number) => string
  newLabel: string
  onAdd: () => void
  onEdit: (item: Expense) => void
}

function KindPanel({ kind, view, items, hasAny, filtered, onClear, emoji, newLabel, onAdd, onEdit }: KindPanelProps) {
  if (items.length === 0 && hasAny) return <FilteredEmpty onClear={onClear} />
  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-input p-8 text-center">
        <div className="font-display text-lg font-semibold">{view.empty}</div>
        <Button className="mt-4" onClick={onAdd}>
          {newLabel}
        </Button>
      </div>
    )
  }
  const estimate = kind === "estimate"
  const regular = items.filter((item) => !item.planned)
  const planned = items.filter((item) => item.planned)
  const row = (item: Expense) => (
    <ExpenseRow key={item.id} item={item} columns={view.columns} emoji={emoji} onEdit={onEdit} />
  )
  return (
    <div className="flex flex-col gap-4">
      <MobileTotal
        label={`${view.short === "Parcelas" ? "Parcelas" : view.tab} no mês`}
        cents={sumCents(items)}
        filtered={filtered}
        onClear={onClear}
      />

      {regular.length > 0 && (
        <MobileList
          items={regular}
          emoji={emoji}
          onEdit={onEdit}
          className={cn(estimate && "border border-dashed border-est ring-0")}
        />
      )}

      {planned.length > 0 && (
        <>
          <div className="flex justify-between text-sm sm:hidden">
            <span className="text-muted-foreground">Planejado (fora do limite)</span>
            <span className="font-semibold tabular-nums">{formatMoney(sumCents(planned))}</span>
          </div>
          <MobileList
            items={planned}
            emoji={emoji}
            onEdit={onEdit}
            className="border border-dashed border-input ring-0"
          />
        </>
      )}

      <Card
        className={cn(
          "hidden gap-0 px-3 py-2 ring-border sm:flex",
          estimate ? "border-t-2 border-dashed border-t-est" : cn("border-t-[3px]", view.border),
        )}
      >
        {estimate && (
          <p className="px-3 pt-2 pb-1 text-sm text-muted-foreground">
            Previsões que já contam no gasto do mês, até você encerrar.
          </p>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10" />
              <TableHead>Nome</TableHead>
              {view.columns.map((column) => (
                <TableHead key={column}>{column}</TableHead>
              ))}
              <TableHead className="text-right">{view.valueHead}</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {regular.map(row)}
            {planned.length > 0 && <SubtotalRow label="No limite" cents={sumCents(regular)} />}
          </TableBody>
          {planned.length > 0 && (
            <TableBody>
              <TableRow className="border-dashed hover:bg-transparent">
                <TableCell
                  colSpan={6}
                  className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                >
                  Planejado (fora do limite)
                </TableCell>
              </TableRow>
              {planned.map(row)}
              <SubtotalRow label="Planejado" cents={sumCents(planned)} />
            </TableBody>
          )}
          <TableFooter className="bg-transparent">
            <FooterRow label={view.footer} cents={sumCents(items)} filtered={filtered} />
          </TableFooter>
        </Table>
      </Card>
    </div>
  )
}

/** A aba tem gastos, mas nenhum passa nos filtros. */
function FilteredEmpty({ onClear }: { onClear: () => void }) {
  return (
    <div className="rounded-lg border border-dashed border-input p-8 text-center">
      <div className="font-display text-lg font-semibold">Nenhum gasto com esses filtros</div>
      <Button variant="outline" className="mt-4" onClick={onClear}>
        Limpar filtros
      </Button>
    </div>
  )
}

/** Total da aba no celular; com filtro, soma só os filtrados e oferece limpar. */
function MobileTotal({
  label,
  cents,
  filtered,
  onClear,
}: {
  label: string
  cents: number
  filtered: boolean
  onClear: () => void
}) {
  return (
    <div className="flex justify-between text-sm sm:hidden">
      <span className={filtered ? "font-medium text-primary" : "text-muted-foreground"}>
        {filtered ? "Total filtrado" : label}
      </span>
      <span className="flex items-center gap-2">
        {filtered && (
          <>
            <button type="button" className="font-medium text-primary" onClick={onClear}>
              Limpar
            </button>
            <span className="text-muted-foreground">·</span>
          </>
        )}
        <span className={cn("font-semibold tabular-nums", filtered && "text-primary")}>{formatMoney(cents)}</span>
      </span>
    </div>
  )
}

/** Rodapé da tabela: o total da aba, ou "Total filtrado" com filtro ativo. */
function FooterRow({ label, cents, filtered }: { label: string; cents: number; filtered: boolean }) {
  return (
    <TableRow>
      <TableCell />
      <TableCell colSpan={3} className={cn(filtered && "text-primary")}>
        {filtered ? "Total filtrado" : label}
      </TableCell>
      <TableCell className={cn("text-right tabular-nums", filtered && "text-primary")}>{formatMoney(cents)}</TableCell>
      <TableCell />
    </TableRow>
  )
}

/** Lista do celular: um card com os gastos, cada um abre a edição. */
function MobileList({
  items,
  emoji,
  onEdit,
  className,
}: {
  items: Expense[]
  emoji: (categoryId: number) => string
  onEdit: (item: Expense) => void
  className?: string
}) {
  return (
    <Card className={cn("gap-0 py-0 ring-border sm:hidden", className)}>
      <ul className="divide-y divide-border/60">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" className="flex w-full items-center gap-3 p-3 text-left" onClick={() => onEdit(item)}>
              <span aria-hidden>{emoji(item.category_id)}</span>
              <span className="flex-1">
                <span className="block text-sm">{item.name}</span>
                <span className="block text-xs text-muted-foreground">{mobileDetail(item)}</span>
              </span>
              <Money cents={monthCents(item)} className="text-sm" />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function ExpenseRow({
  item,
  columns,
  emoji,
  onEdit,
}: {
  item: Expense
  columns: [Column, Column]
  emoji: (categoryId: number) => string
  onEdit: (item: Expense) => void
}) {
  return (
    <TableRow>
      <TableCell aria-hidden>{emoji(item.category_id)}</TableCell>
      <TableCell>
        {item.name}
        {item.prepayment && (
          <div className="mt-0.5 text-xs text-muted-foreground">{prepaymentDetail(item.prepayment)}</div>
        )}
      </TableCell>
      {columns.map((column) => (
        <TableCell key={column} className={column === "Pagamento" ? undefined : "text-muted-foreground"}>
          <ColumnValue column={column} item={item} />
        </TableCell>
      ))}
      <TableCell className="text-right">
        <Money cents={monthCents(item)} />
      </TableCell>
      <TableCell>
        <Button variant="ghost" size="icon-sm" aria-label={`Editar ${item.name}`} onClick={() => onEdit(item)}>
          ⋯
        </Button>
      </TableCell>
    </TableRow>
  )
}

/** Subtotal de um grupo da tabela: "No limite" ou "Planejado". */
function SubtotalRow({ label, cents }: { label: string; cents: number }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell />
      <TableCell colSpan={3}>{label}</TableCell>
      <TableCell className="text-right font-medium tabular-nums">{formatMoney(cents)}</TableCell>
      <TableCell />
    </TableRow>
  )
}

function Money({ cents, className }: { cents: number; className?: string }) {
  return <span className={cn("tabular-nums", cents < 0 && "text-positive", className)}>{formatMoney(cents)}</span>
}

function ColumnValue({ column, item }: { column: Column; item: Expense }) {
  switch (column) {
    case "Pagamento":
      return PAYMENT[item.payment]
    case "Desde":
      return item.start_month ? monthLabel(item.start_month) : ""
    case "Data":
      return item.date ? formatDay(item.date) : ""
    case "Parcela":
      return item.installment ? <InstallmentTrack {...item.installment} /> : ""
  }
}

/**
 * "2 de 4" e a trilha de quadradinhos: pagos (com o do mês) na cor do tipo, os antecipados (os
 * últimos) hachurados, o resto em lavanda.
 */
function InstallmentTrack({ number, total, prepaid }: Schemas["InstallmentNumber"]) {
  return (
    <div className="flex items-center gap-2 text-foreground">
      <span className="tabular-nums">
        {number} de {total}
      </span>
      <span aria-hidden className="flex gap-0.5">
        {Array.from({ length: total }, (_, i) => (
          <i
            key={i}
            className={cn("block h-1.5 rounded-sm", total > 6 ? "w-1.5" : "w-3", squareColor(i, number, total - prepaid))}
          />
        ))}
      </span>
    </div>
  )
}

const PREPAID_SQUARE =
  "bg-[repeating-linear-gradient(-45deg,var(--color-par)_0_1.5px,transparent_1.5px_3px)] outline outline-par -outline-offset-1"

function squareColor(i: number, number: number, firstPrepaid: number): string {
  if (i < number) return "bg-par"
  return i >= firstPrepaid ? PREPAID_SQUARE : "bg-secondary"
}

/** "+4 antecipadas · −R$ 40,00"; sem desconto, só "+4 antecipadas". */
function prepaymentDetail({ count, discount_cents }: Schemas["PrepaymentInMonth"]): string {
  const detail = `+${count} antecipadas`
  return discount_cents ? `${detail} · ${formatMoney(-discount_cents)}` : detail
}

function mobileDetail(item: Expense): string {
  const payment = PAYMENT[item.payment].toLowerCase()
  if (item.date) return `${formatDay(item.date)}, ${payment}`
  if (item.installment) {
    const prepaid = item.prepayment ? ` · +${item.prepayment.count} antecipadas` : ""
    return `${item.installment.number} de ${item.installment.total}${prepaid}, ${payment}`
  }
  return item.start_month ? `desde ${monthLabel(item.start_month)}, ${payment}` : payment
}
