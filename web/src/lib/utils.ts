import { toast } from "sonner"

import type { Schemas } from "@/api/client"

export { cn } from "cn"

// Dinheiro em centavos inteiros (ADR 0007); reais só na borda.
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })

export function formatMoney(cents: number): string {
  return brl.format(cents / 100).replace("-", "−")
}

/**
 * "1.234,56", "-15,30", "12.50" ou "R$ 9" → centavos. Sem vírgula e com 1 ou 2 dígitos depois
 * do ponto, o ponto é decimal; senão, é milhar. Texto que não é valor vira 0 (a API recusa).
 */
export function parseCents(text: string): number {
  const compact = text.replace(/R\$|\s/g, "")
  const decimalDot = /^[-−]?\d+\.\d{1,2}$/.test(compact)
  const match = (decimalDot ? compact.replace(".", ",") : compact.replace(/\./g, ""))
    .match(/^([-−])?(\d+)(?:,(\d{1,2}))?$/)
  if (!match) return 0
  const fraction = match[3] ? Number(match[3].padEnd(2, "0")) : 0
  const cents = Number(match[2]) * 100 + fraction
  return match[1] ? -cents : cents
}

/** Centavos → texto do input ("1.234,56"). */
export function centsToInput(cents: number): string {
  return new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2 }).format(cents / 100)
}

const MONTHS = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
]

function splitMonth(month: string): [number, number] {
  const [year, number] = month.split("-").map(Number)
  return [year, number]
}

/** "2026-12" → "Dezembro/26". */
export function monthLabel(month: string): string {
  const [year, number] = splitMonth(month)
  return `${MONTHS[number - 1]}/${String(year).slice(2)}`
}

/** "2026-12" → "Dez/26". */
export function monthShort(month: string): string {
  const [year, number] = splitMonth(month)
  return `${MONTHS[number - 1].slice(0, 3)}/${String(year).slice(2)}`
}

/** "2026-12" → "dezembro". */
export function monthName(month: string): string {
  return MONTHS[splitMonth(month)[1] - 1].toLowerCase()
}

export function shiftMonth(month: string, delta: number): string {
  const [year, number] = splitMonth(month)
  const index = year * 12 + number - 1 + delta
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`
}

/** Quantos meses `month` está depois de `start`. */
export function monthsBetween(start: string, month: string): number {
  const [y1, m1] = splitMonth(start)
  const [y2, m2] = splitMonth(month)
  return (y2 - y1) * 12 + (m2 - m1)
}

/** Meses ao redor de `month`, para os Selects de mês. */
export function monthsAround(month: string): string[] {
  return Array.from({ length: 25 }, (_, i) => shiftMonth(month, i - 12))
}

function pad(n: number): string {
  return String(n).padStart(2, "0")
}

export function currentMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
}

export function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** "2026-12-03" → "03/12". */
export function formatDay(date: string): string {
  const [, month, day] = date.split("-")
  return `${day}/${month}`
}

export type ExpenseKind = Schemas["ExpenseKind"]

export const EXPENSE_KINDS: ExpenseKind[] = ["recurring", "installment", "one_off", "estimate"]

/** Total do mês por tipo de gasto. */
export function kindTotals(expenses: Schemas["ExpenseInMonth"][]): Record<ExpenseKind, number> {
  const totals: Record<ExpenseKind, number> = { recurring: 0, installment: 0, one_off: 0, estimate: 0 }
  for (const expense of expenses) totals[expense.kind] += monthCents(expense)
  return totals
}

type Amount = { amount_cents: number; prepayment?: { amount_cents: number } | null }

/** Valor que o lançamento pesa no mês: com a antecipação de parcelas, quando há (ADR 0012). */
export function monthCents(item: Amount): number {
  return item.amount_cents + (item.prepayment?.amount_cents ?? 0)
}

export function sumCents(items: Amount[]): number {
  return items.reduce((total, item) => total + monthCents(item), 0)
}

type ApiCall = Promise<{ error?: { message: string }; response: Response }>

/** Roda a chamada e mostra o toast de erro do mockup. Devolve se deu certo. */
export async function saveOrToast(call: () => ApiCall, failTitle: string): Promise<boolean> {
  try {
    const { error, response } = await call()
    if (!error) return true
    if (response.status < 500) {
      toast.error(failTitle, { description: error.message })
      return false
    }
  } catch {
    // erro de rede: cai no toast genérico abaixo
  }
  toast.error(`${failTitle}. Confira a conexão e tente de novo.`)
  return false
}
