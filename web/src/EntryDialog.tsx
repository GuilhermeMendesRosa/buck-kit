import { useQueryClient } from "@tanstack/react-query"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { KindDot } from "@/LimitRuler"
import {
  centsToInput,
  cn,
  monthLabel,
  monthsAround,
  monthsBetween,
  monthShort,
  parseCents,
  saveOrToast,
  shiftMonth,
  today,
  type ExpenseKind,
} from "@/lib/utils"

type IncomeKind = Schemas["IncomeKind"]
type Payment = Schemas["Payment"]

/** O que o diálogo lança ou edita. Sem `item`, é um lançamento novo. */
export type EntryTarget =
  | { entity: "income"; kind: IncomeKind; item?: Schemas["Income"] }
  | { entity: "expense"; kind: ExpenseKind; item?: Schemas["ExpenseInMonth"] }

type EntryDialogProps = {
  api: Api
  /** Mês da tela: padrão dos campos de mês e ponto de partida da edição de série. */
  month: string
  target: EntryTarget | null
  categories: Schemas["Category"][]
  onClose: () => void
}

export function EntryDialog(props: EntryDialogProps) {
  const { target, onClose } = props
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      {target && (
        <DialogContent className="gap-5 p-6 sm:max-w-md" showCloseButton={false}>
          <EntryForm {...props} target={target} />
        </DialogContent>
      )}
    </Dialog>
  )
}

type Kind = IncomeKind | ExpenseKind

type FormState = {
  kind: Kind
  name: string
  amount: string
  date: string
  month: string
  startMonth: string
  installments: string
  payment: Payment
  /** Vazio = ❔ Outros. */
  categoryId: string
}

const isSeries = (kind: Kind) => kind === "fixed" || kind === "recurring" || kind === "estimate"
const hasDate = (kind: Kind) => kind === "variable" || kind === "one_off"

const INCOME_TABS: [IncomeKind, string][] = [
  ["fixed", "Fixa"],
  ["variable", "Variável"],
]

const EXPENSE_TABS: [ExpenseKind, string][] = [
  ["recurring", "Recorrente"],
  ["installment", "Parcelas"],
  ["one_off", "Pontual"],
  ["estimate", "Estimativa"],
]

const EDIT_TITLE: Record<Kind, string> = {
  fixed: "Editar entrada",
  variable: "Editar entrada",
  recurring: "Editar recorrente",
  estimate: "Editar estimativa",
  installment: "Editar parcelamento",
  one_off: "Editar gasto",
}

function initialState(target: EntryTarget, month: string): FormState {
  const blank: FormState = {
    kind: target.kind,
    name: "",
    amount: "",
    date: today(),
    month,
    startMonth: month,
    installments: "",
    payment: "credit",
    categoryId: "",
  }
  return target.item ? { ...blank, ...fromItem(target.item, month) } : blank
}

/** Campos do formulário a partir do lançamento editado. */
function fromItem(item: Schemas["Income"] | Schemas["ExpenseInMonth"], month: string): Partial<FormState> {
  const fields = {
    name: item.name,
    amount: centsToInput(item.amount_cents),
    date: item.date || today(),
    startMonth: item.start_month || month,
  }
  if (!("payment" in item)) return fields
  return {
    ...fields,
    installments: String(item.installments || ""),
    payment: item.payment,
    categoryId: String(item.category_id),
  }
}

/** Categoria escolhida, ou ❔ Outros quando nenhuma foi escolhida. */
function categoryOrOther(categoryId: string, categories: Schemas["Category"][]): string {
  const otherId = categories.find((category) => category.emoji === "❔")?.id
  return categoryId || String(otherId || "")
}

/** Onde o lançamento cai: mês e data, parcelas, ou o início da série (que a edição não muda). */
function placement(form: FormState, editing: boolean) {
  if (hasDate(form.kind)) return { month: form.month, date: form.date }
  if (form.kind === "installment")
    return { start_month: form.startMonth, installments: Number(form.installments) || 0 }
  return editing ? {} : { start_month: form.startMonth }
}

type SaveCall = Parameters<typeof saveOrToast>[0]

/** A chamada que grava o formulário: POST no lançamento novo, PATCH a partir do mês da tela. */
function saveCall(api: Api, target: EntryTarget, form: FormState, month: string, categoryId: string): SaveCall {
  const id = target.item?.id
  const base = {
    name: form.name,
    amount_cents: parseCents(form.amount),
    ...placement(form, id !== undefined),
  }
  const query = { month }
  if (target.entity === "income")
    return () =>
      id === undefined
        ? api.POST("/api/incomes", { body: { ...base, kind: form.kind as IncomeKind } })
        : api.PATCH("/api/incomes/{id}", { params: { path: { id }, query }, body: base })
  const expense = { ...base, payment: form.payment, category_id: Number(categoryId) }
  return () =>
    id === undefined
      ? api.POST("/api/expenses", { body: { ...expense, kind: form.kind as ExpenseKind } })
      : api.PATCH("/api/expenses/{id}", { params: { path: { id }, query }, body: expense })
}

/** A chamada que encerra (série) ou apaga o lançamento a partir do mês da tela. */
function removeCall(api: Api, entity: EntryTarget["entity"], id: number, month: string): SaveCall {
  const params = { path: { id }, query: { month } }
  return () =>
    entity === "income"
      ? api.DELETE("/api/incomes/{id}", { params })
      : api.DELETE("/api/expenses/{id}", { params })
}

function dialogTitle(editing: boolean, isExpense: boolean, kind: Kind): string {
  if (editing) return EDIT_TITLE[kind]
  return isExpense ? "Novo gasto" : "Nova entrada"
}

function submitLabel(editing: boolean, isExpense: boolean): string {
  if (editing) return "Salvar"
  return isExpense ? "Salvar gasto" : "Salvar entrada"
}

function removeLabel(kind: Kind, month: string): string {
  if (isSeries(kind)) return `Encerrar a partir de ${monthShort(month)}`
  return kind === "installment" ? "Apagar compra" : "Apagar"
}

type FieldKey = "date" | "month" | "startMonth" | "installments" | "payment" | "category"

/**
 * Linhas do formulário conforme o tipo (mockup, frames 7 e 8): o campo ao lado do Valor e os
 * da linha de baixo. Na edição de série, o início não muda e o Pagamento sobe para o lado do Valor.
 */
function fieldLayout(kind: Kind, editing: boolean, isExpense: boolean): [FieldKey | null, FieldKey[]] {
  if (hasDate(kind)) return ["date", isExpense ? ["month", "payment", "category"] : ["month"]]
  if (kind === "installment") return ["installments", ["startMonth", "payment", "category"]]
  if (!isExpense) return [editing ? null : "startMonth", []]
  return editing ? ["payment", ["category"]] : ["startMonth", ["payment", "category"]]
}

function EntryForm({ api, month, target, categories, onClose }: EntryDialogProps & { target: EntryTarget }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => initialState(target, month))
  const set = (patch: Partial<FormState>) => setForm((current) => ({ ...current, ...patch }))
  const item = target.item
  const editing = item !== undefined
  const isExpense = target.entity === "expense"
  const failTitle = isExpense ? "Gasto não salvo" : "Entrada não salva"
  const categoryId = categoryOrOther(form.categoryId, categories)

  async function finish(call: SaveCall) {
    if (await saveOrToast(call, failTitle)) {
      await queryClient.invalidateQueries({ queryKey: ["month"] })
      onClose()
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void finish(saveCall(api, target, form, month, categoryId))
  }

  const field: Record<FieldKey | "amount", ReactNode> = {
    amount: (
      <Field key="amount" label={form.kind === "installment" ? "Valor da parcela" : "Valor"}>
        {(id) => <MoneyInput id={id} value={form.amount} onChange={(amount) => set({ amount })} />}
      </Field>
    ),
    date: (
      <Field key="date" label="Data">
        {(id) => (
          <Input id={id} type="date" className="h-10" value={form.date} onChange={(e) => set({ date: e.target.value })} />
        )}
      </Field>
    ),
    month: (
      <Field key="month" label="Mês">
        {(id) => <MonthSelect id={id} around={month} value={form.month} onChange={(value) => set({ month: value })} />}
      </Field>
    ),
    startMonth: (
      <Field key="start" label={form.kind === "installment" ? "1ª parcela em" : "Começa em"}>
        {(id) => (
          <MonthSelect id={id} around={month} value={form.startMonth} onChange={(startMonth) => set({ startMonth })} />
        )}
      </Field>
    ),
    installments: (
      <Field key="installments" label="Nº de parcelas">
        {(id) => (
          <Input
            id={id}
            inputMode="numeric"
            className="h-10 tabular-nums"
            value={form.installments}
            onChange={(e) => set({ installments: e.target.value })}
          />
        )}
      </Field>
    ),
    payment: (
      <Field key="payment" label="Pagamento">
        {(id) => (
          <Select value={form.payment} onValueChange={(payment) => set({ payment: payment as Payment })}>
            <SelectTrigger id={id} className="h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="credit">Crédito</SelectItem>
              <SelectItem value="debit">Débito</SelectItem>
            </SelectContent>
          </Select>
        )}
      </Field>
    ),
    category: (
      <Field key="category" label="Categoria">
        {(id) => (
          <Select value={categoryId} onValueChange={(value) => set({ categoryId: value })}>
            <SelectTrigger id={id} className="h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {categories.map((category) => (
                <SelectItem key={category.id} value={String(category.id)}>
                  {category.emoji} {category.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
    ),
  }

  const [second, third] = fieldLayout(form.kind, editing, isExpense)

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle className="font-display text-xl font-semibold">
          {dialogTitle(editing, isExpense, form.kind)}
        </DialogTitle>
        <DialogDescription>
          <Description editing={editing} kind={form.kind} month={month} itemMonth={form.month} />
        </DialogDescription>
      </DialogHeader>

      {!editing && (
        <KindTabs isExpense={isExpense} value={form.kind} onChange={(kind) => set({ kind })} />
      )}

      <Field label="Nome">
        {(id) => <Input id={id} className="h-10" value={form.name} onChange={(e) => set({ name: e.target.value })} />}
      </Field>

      <div className="grid grid-cols-2 gap-3">
        {field.amount}
        {second && field[second]}
      </div>

      <FieldRow>{third.map((key) => field[key])}</FieldRow>

      {form.kind === "installment" && (
        <InstallmentPreview month={month} start={form.startMonth} total={Number(form.installments)} />
      )}

      <DialogFooter className="m-0 flex-row items-center justify-between gap-2 border-t-0 bg-transparent p-0 sm:justify-between">
        {editing ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => void finish(removeCall(api, target.entity, item.id, month))}
          >
            {removeLabel(form.kind, month)}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit">{submitLabel(editing, isExpense)}</Button>
        </div>
      </DialogFooter>
    </form>
  )
}

function Description({
  editing,
  kind,
  month,
  itemMonth,
}: {
  editing: boolean
  kind: Kind
  month: string
  itemMonth: string
}) {
  if (editing && isSeries(kind))
    return (
      <>
        As mudanças valem de <b className="text-foreground">{monthLabel(month)}</b> em diante. Os
        meses anteriores ficam como estão.
      </>
    )
  if (editing && kind === "installment") return <>As mudanças valem para todas as parcelas.</>
  return <>Entra em {monthLabel(hasDate(kind) ? itemMonth : month)}.</>
}

/** "Em Dezembro/26 aparece como 2 de 4. A última parcela cai em Fevereiro/27." */
function InstallmentPreview({ month, start, total }: { month: string; start: string; total: number }) {
  if (!Number.isInteger(total) || total < 1) return null
  const number = monthsBetween(start, month) + 1
  const shown =
    number >= 1 && number <= total
      ? `Em ${monthLabel(month)} aparece como ${number} de ${total}.`
      : `Não aparece em ${monthLabel(month)}.`
  return (
    <div className="rounded-md border border-border bg-secondary px-3 py-2 text-sm text-muted-foreground">
      {shown} A última parcela cai em {monthLabel(shiftMonth(start, total - 1))}.
    </div>
  )
}

/** Linha de campos lado a lado; some quando o tipo não tem campos nela. */
function FieldRow({ children }: { children: ReactNode[] }) {
  if (children.length === 0) return null
  return (
    <div className={cn("grid gap-3", ["", "grid-cols-1", "grid-cols-2", "grid-cols-3"][children.length])}>
      {children}
    </div>
  )
}

/** Abas de tipo do lançamento novo; as de gasto têm a bolinha da cor do tipo. */
function KindTabs({ isExpense, value, onChange }: { isExpense: boolean; value: Kind; onChange: (kind: Kind) => void }) {
  return (
    <Tabs value={value} onValueChange={(kind) => onChange(kind as Kind)}>
      <TabsList className="h-10 w-full border border-border bg-card">
        {(isExpense ? EXPENSE_TABS : INCOME_TABS).map(([kind, label]) => (
          <KindTab key={kind} value={kind}>
            {isExpense && <KindDot kind={kind as ExpenseKind} />}
            {label}
          </KindTab>
        ))}
      </TabsList>
    </Tabs>
  )
}

function KindTab({ value, children }: { value: string; children: ReactNode }) {
  return (
    <TabsTrigger
      value={value}
      className="px-1.5 text-xs data-active:bg-secondary data-active:font-semibold data-active:text-primary data-active:shadow-none sm:text-sm"
    >
      {children}
    </TabsTrigger>
  )
}

/** Label + controle, ligados pelo id. */
export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="grid gap-2">
      <Label htmlFor={id} className="text-muted-foreground">
        {label}
      </Label>
      {children(id)}
    </div>
  )
}

/** Input de valor em reais com o prefixo "R$"; o texto vira centavos no envio. */
export function MoneyInput({
  id,
  value,
  onChange,
  className,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">
        R$
      </span>
      <Input
        id={id}
        inputMode="decimal"
        placeholder="0,00"
        className={cn("h-10 pl-9 tabular-nums", className)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

function MonthSelect({
  id,
  around,
  value,
  onChange,
}: {
  id: string
  around: string
  value: string
  onChange: (value: string) => void
}) {
  const options = monthsAround(around)
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="h-10 w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(options.includes(value) ? options : [value, ...options]).map((option) => (
          <SelectItem key={option} value={option}>
            {monthShort(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
