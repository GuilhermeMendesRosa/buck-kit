import { useQueryClient } from "@tanstack/react-query"
import { useId, useState, type FormEvent, type ReactNode } from "react"

import type { Api, Schemas } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import {
  centsToInput,
  cn,
  formatMoney,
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

/**
 * O diálogo do protótipo: bottom sheet que sobe de baixo no celular e diálogo de 480px centrado a
 * partir de 640px. Vale para o lançamento e para a meta de poupança.
 */
export const SHEET = cn(
  "top-auto bottom-0 left-0 block max-h-[92%] w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto overscroll-contain rounded-none rounded-t-[22px] bg-card px-5 pt-2 pb-[max(20px,env(safe-area-inset-bottom))] text-base text-card-foreground shadow-[0_-10px_40px_-10px_rgb(0_0_0/.3)] ring-0 duration-300 ease-(--ease-out)",
  "data-open:zoom-in-100 data-open:slide-in-from-bottom data-closed:zoom-out-100 data-closed:slide-out-to-bottom",
  "sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:max-h-[86%] sm:w-[480px] sm:max-w-[480px] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[20px] sm:p-6 sm:duration-200 sm:data-open:zoom-in-[.98] sm:data-open:slide-in-from-bottom-4 sm:data-closed:zoom-out-[.98] sm:data-closed:slide-out-to-bottom-0",
)

/** Puxador do bottom sheet; some no diálogo centrado. */
export function Grabber() {
  return <div aria-hidden className="mx-auto mt-0.5 mb-3.5 h-[5px] w-10 rounded-[5px] bg-input sm:hidden" />
}

/** Controle segmentado do protótipo (`.seg`) sobre o `Tabs` do shadcn. */
export const SEG_LIST =
  "h-auto gap-[2px] rounded-xl bg-surface-2 p-[3px] group-data-horizontal/tabs:h-auto"
export const SEG_TRIGGER =
  "h-[34px] flex-none rounded-[9px] border-0 px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-active:bg-card data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-[0_1px_2px_rgb(0_0_0/.12)] dark:text-muted-foreground dark:data-active:border-transparent dark:data-active:bg-card dark:data-active:text-foreground"

/** Input do sheet: 46px, cantos de 12px e fundo da página. */
const INPUT =
  "h-[46px] rounded-xl border-input bg-background px-3 text-base md:text-base dark:bg-background focus-visible:border-transparent focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-ring"
const SELECT =
  "w-full rounded-xl border-input bg-background px-3 text-base data-[size=default]:h-[46px] dark:bg-background dark:hover:bg-background"

export function EntryDialog(props: EntryDialogProps) {
  const { target, onClose } = props
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      {target && (
        <DialogContent className={SHEET} showCloseButton={false}>
          <Grabber />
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
  /** Quanto da entrada variável vai pro limite (ADR 0013). */
  released: string
  /** Gasto planejado, fora do limite (ADR 0013). */
  planned: boolean
}

const isSeries = (kind: Kind) => kind === "fixed" || kind === "recurring" || kind === "estimate"
const hasDate = (kind: Kind) => kind === "variable" || kind === "one_off"

const INCOME_TABS: [IncomeKind, string][] = [
  ["fixed", "Fixa"],
  ["variable", "Variável"],
]

const EXPENSE_TABS: [ExpenseKind, string][] = [
  ["one_off", "Pontual"],
  ["recurring", "Recorrente"],
  ["installment", "Parcelamento"],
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
    released: "",
    planned: false,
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
  if (!("payment" in item)) return { ...fields, released: centsToInput(item.released_cents) }
  return {
    ...fields,
    installments: String(item.installments || ""),
    payment: item.payment,
    categoryId: String(item.category_id),
    planned: item.planned,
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
  if (target.entity === "income") {
    const income = form.kind === "variable" ? { ...base, released_cents: parseCents(form.released) } : base
    return () =>
      id === undefined
        ? api.POST("/api/incomes", { body: { ...income, kind: form.kind as IncomeKind } })
        : api.PATCH("/api/incomes/{id}", { params: { path: { id }, query }, body: income })
  }
  const expense = { ...base, payment: form.payment, category_id: Number(categoryId), planned: form.planned }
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
  if (editing) return "Salvar Alterações"
  return isExpense ? "Salvar Gasto" : "Salvar Entrada"
}

function removeLabel(kind: Kind, month: string): string {
  if (isSeries(kind)) return `Encerrar a partir de ${monthShort(month)}`
  return kind === "installment" ? "Apagar compra" : "Apagar"
}

type FieldKey = "date" | "month" | "released" | "startMonth" | "installments" | "category"

/**
 * Campos do tipo, em linhas de até dois lado a lado (protótipo: Categoria + Data). Na edição de
 * série, o início não muda e sai do formulário.
 */
function fieldRows(kind: Kind, editing: boolean, isExpense: boolean): FieldKey[][] {
  if (hasDate(kind)) return isExpense ? [["category", "date"], ["month"]] : [["date", "month"], ["released"]]
  if (kind === "installment") return [["category", "installments"], ["startMonth"]]
  const start: FieldKey[] = editing ? [] : ["startMonth"]
  return isExpense ? [["category", ...start]] : [start]
}

/** A compra parcelada em edição, com a parcela do mês; `undefined` se não houver parcela no mês. */
function installmentOf(target: EntryTarget) {
  if (target.entity !== "expense" || !target.item?.installment) return undefined
  return { item: target.item, installment: target.item.installment }
}

const NAME_PLACEHOLDER: Record<EntryTarget["entity"], string | undefined> = {
  expense: "Ex.: Mercado Giassi…",
  income: undefined,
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
  const current = installmentOf(target)

  async function finish(call: SaveCall, title = failTitle) {
    if (await saveOrToast(call, title)) {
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
        {(id) => <MoneyInput id={id} value={form.amount} onChange={(amount) => set({ amount })} big />}
      </Field>
    ),
    date: (
      <Field key="date" label="Data">
        {(id) => (
          <Input id={id} type="date" className={cn(INPUT, "appearance-none text-left [&::-webkit-date-and-time-value]:text-left")} value={form.date} onChange={(e) => set({ date: e.target.value })} />
        )}
      </Field>
    ),
    month: (
      <Field key="month" label="Mês">
        {(id) => <MonthSelect id={id} around={month} value={form.month} onChange={(value) => set({ month: value })} />}
      </Field>
    ),
    released: (
      <Field key="released" label="Vai pro limite">
        {(id) => <MoneyInput id={id} value={form.released} onChange={(released) => set({ released })} />}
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
            className={cn(INPUT, "tabular-nums")}
            value={form.installments}
            onChange={(e) => set({ installments: e.target.value })}
          />
        )}
      </Field>
    ),
    category: (
      <Field key="category" label="Categoria">
        {(id) => (
          <Select value={categoryId} onValueChange={(value) => set({ categoryId: value })}>
            <SelectTrigger id={id} className={SELECT}>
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

  return (
    <form onSubmit={submit}>
      <DialogHeader className="gap-1">
        <DialogTitle className="font-display text-xl leading-tight font-semibold">
          {dialogTitle(editing, isExpense, form.kind)}
        </DialogTitle>
        <DialogDescription>
          <Description editing={editing} kind={form.kind} month={month} itemMonth={form.month} />
        </DialogDescription>
      </DialogHeader>

      {!editing && (
        <KindTabs isExpense={isExpense} value={form.kind} onChange={(kind) => set({ kind })} />
      )}

      {field.amount}

      <Field label="Nome">
        {(id) => (
          <Input
            id={id}
            className={INPUT}
            placeholder={NAME_PLACEHOLDER[target.entity]}
            autoComplete="off"
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        )}
      </Field>

      {fieldRows(form.kind, editing, isExpense).map((row) => (
        <FieldRow key={row.join()}>{row.map((key) => field[key])}</FieldRow>
      ))}

      {isExpense && (
        <Segmented
          label="Pagamento"
          value={form.payment}
          onChange={(payment) => set({ payment: payment as Payment })}
          options={[
            ["credit", "Crédito"],
            ["debit", "Débito"],
          ]}
        />
      )}

      <PlannedCheckbox visible={isExpense} checked={form.planned} onChange={(planned) => set({ planned })} />

      {form.kind === "installment" && (
        <InstallmentPreview
          month={month}
          start={form.startMonth}
          total={Number(form.installments)}
          prepaid={current?.installment.prepaid ?? 0}
        />
      )}

      {current && (
        <PrepaymentSection
          api={api}
          month={month}
          item={current.item}
          installment={current.installment}
          onDone={finish}
        />
      )}

      <DialogFooter className="m-0 mt-6 flex-row gap-2.5 border-t-0 bg-transparent p-0 sm:justify-stretch">
        <Button type="button" variant="outline" className={cn(ACTION, "border-input dark:bg-card")} onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" className={ACTION}>
          {submitLabel(editing, isExpense)}
        </Button>
      </DialogFooter>
      {editing && (
        <Button
          type="button"
          variant="ghost"
          className="mt-2 h-11 w-full rounded-[11px] text-[.9375rem] text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => void finish(removeCall(api, target.entity, item.id, month))}
        >
          {removeLabel(form.kind, month)}
        </Button>
      )}
    </form>
  )
}

/** Botão de largura total do rodapé do sheet. */
const ACTION = "h-12 flex-1 rounded-[11px] text-[.9375rem] font-medium"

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

/**
 * "Em Dezembro/26 aparece como 2 de 4. A última parcela cai em Fevereiro/27." A última já desconta
 * as parcelas antecipadas até o mês (`prepaid`).
 */
function InstallmentPreview({
  month,
  start,
  total,
  prepaid,
}: {
  month: string
  start: string
  total: number
  prepaid: number
}) {
  if (!Number.isInteger(total) || total < 1) return null
  const number = monthsBetween(start, month) + 1
  const shown =
    number >= 1 && number <= total
      ? `Em ${monthLabel(month)} aparece como ${number} de ${total}.`
      : `Não aparece em ${monthLabel(month)}.`
  return (
    <div className="mt-4 rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm text-muted-foreground">
      {shown} A última parcela cai em {monthLabel(shiftMonth(start, total - prepaid - 1))}.
    </div>
  )
}

/**
 * Antecipar as últimas parcelas no mês da tela (ADR 0012) ou desfazer a antecipação do mês. Some
 * quando não sobra parcela depois da do mês.
 */
function PrepaymentSection({
  api,
  month,
  item,
  installment,
  onDone,
}: {
  api: Api
  month: string
  item: Schemas["ExpenseInMonth"]
  installment: Schemas["InstallmentNumber"]
  onDone: (call: SaveCall, title?: string) => Promise<void>
}) {
  const [count, setCount] = useState("")
  const [discount, setDiscount] = useState("")
  const prepayment = item.prepayment
  if (prepayment)
    return (
      <div className="mt-5 grid gap-2 border-t border-border pt-4">
        <div className="font-display text-base font-semibold">Antecipação em {monthLabel(month)}</div>
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-muted-foreground">
            {prepayment.count} parcelas com {formatMoney(prepayment.discount_cents)} de desconto:{" "}
            <b className="text-foreground">{formatMoney(prepayment.amount_cents)}</b>.
          </div>
          <Button
            type="button"
            variant="outline"
            className="border-transparent text-destructive"
            onClick={() =>
              void onDone(() => api.DELETE("/api/prepayments/{id}", { params: { path: { id: prepayment.id } } }))
            }
          >
            Desfazer antecipação
          </Button>
        </div>
      </div>
    )
  const max = installment.total - installment.prepaid - installment.number
  if (max < 1) return null
  const quantity = Number(count)
  const valid = count !== "" && Number.isInteger(quantity) && quantity >= 1
  const discountCents = parseCents(discount)
  const body = { month, count: quantity, discount_cents: discountCents }
  const antecipate = () =>
    void onDone(
      () => api.POST("/api/expenses/{id}/prepayments", { params: { path: { id: item.id } }, body }),
      "Antecipação não salva",
    )
  return (
    <div className="mt-5 grid gap-3 border-t border-border pt-4">
      <div className="font-display text-base font-semibold">Antecipar parcelas em {monthLabel(month)}</div>
      <div
        className="grid grid-cols-[1fr_1fr_auto] items-end gap-3"
        onKeyDown={(event) => {
          if (event.key !== "Enter") return
          event.preventDefault() // Enter aqui antecipa, em vez de enviar o Salvar do formulário
          antecipate()
        }}
      >
        <Field label="Quantas">
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              className={cn(INPUT, "tabular-nums")}
              value={count}
              onChange={(e) => setCount(e.target.value)}
            />
          )}
        </Field>
        <Field label="Desconto">{(id) => <MoneyInput id={id} value={discount} onChange={setDiscount} />}</Field>
        <Button type="button" variant="outline" className="h-[46px] rounded-xl px-3.5 text-[.9375rem] dark:bg-card" onClick={antecipate}>
          Antecipar
        </Button>
      </div>
      {valid && (
        <div className="text-sm text-muted-foreground">
          Você paga <b className="text-foreground">{formatMoney(quantity * item.amount_cents - discountCents)}</b> em
          vez de {formatMoney(quantity * item.amount_cents)}. A última parcela passa para{" "}
          <b className="text-foreground">{monthLabel(shiftMonth(month, max - quantity))}</b>. Dá para antecipar até{" "}
          {max}.
        </div>
      )}
    </div>
  )
}

/** Caixinha do gasto planejado (ADR 0013); some na entrada. */
function PlannedCheckbox({
  visible,
  checked,
  onChange,
}: {
  visible: boolean
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  if (!visible) return null
  return (
    <div className="mt-4 flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={id}>Gasto planejado (fora do limite)</Label>
    </div>
  )
}

/** Linha do sheet: um campo de largura total ou dois lado a lado; some sem campos. */
function FieldRow({ children }: { children: ReactNode[] }) {
  if (children.length === 0) return null
  return <div className={cn("grid gap-3", children.length > 1 && "grid-cols-2")}>{children}</div>
}

/** Tipo do lançamento novo: grade 2×2 no gasto, Fixa | Variável na entrada. */
function KindTabs({ isExpense, value, onChange }: { isExpense: boolean; value: Kind; onChange: (kind: Kind) => void }) {
  return <Segmented label="Tipo" value={value} onChange={(kind) => onChange(kind as Kind)} options={isExpense ? EXPENSE_TABS : INCOME_TABS} />
}

/** Rótulo + controle segmentado de largura total (Tipo, Pagamento). */
function Segmented({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: [string, string][]
}) {
  const id = useId()
  return (
    <div className="mt-4 flex flex-col gap-1.5">
      <span id={id} className="text-sm font-medium text-muted-foreground">
        {label}
      </span>
      <Tabs value={value} onValueChange={onChange}>
        <TabsList aria-labelledby={id} className={cn(SEG_LIST, "grid w-full grid-cols-2")}>
          {options.map(([option, text]) => (
            <TabsTrigger key={option} value={option} className={cn(SEG_TRIGGER, "w-full")}>
              {text}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  )
}

/** Label + controle, ligados pelo id. */
export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="mt-4 grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="text-sm font-medium text-muted-foreground">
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
  big,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  /** O Valor grande do sheet (60px, fonte de display). */
  big?: boolean
}) {
  return (
    <div className="relative">
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground",
          big ? "left-3.5 font-display text-2xl leading-none font-semibold" : "left-3",
        )}
      >
        R$
      </span>
      <Input
        id={id}
        inputMode="decimal"
        placeholder="0,00"
        autoComplete="off"
        className={cn(
          INPUT,
          "tabular-nums",
          big ? "h-[60px] pl-[52px] font-display text-[1.75rem] leading-none font-bold tracking-[-0.02em] md:text-[1.75rem]" : "pl-9",
        )}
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
      <SelectTrigger id={id} className={SELECT}>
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
