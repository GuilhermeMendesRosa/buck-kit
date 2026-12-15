import { cn, EXPENSE_KINDS, type ExpenseKind } from "@/lib/utils"

/** Cor de cada tipo de gasto: a mesma na régua, na bolinha da aba e na borda da tabela. */
export const KIND_COLOR: Record<ExpenseKind, string> = {
  recurring: "bg-rec",
  installment: "bg-par",
  one_off: "bg-pon",
  estimate: "bg-est-hatch shadow-[inset_0_0_0_1px_var(--est)]",
}

/** Bolinha da cor do tipo; a da estimativa é hachurada com contorno. */
export function KindDot({ kind }: { kind: ExpenseKind }) {
  return (
    <i
      aria-hidden
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        KIND_COLOR[kind],
        kind === "estimate" && "outline outline-1 -outline-offset-1 outline-est",
      )}
    />
  )
}

type LimitRulerProps = {
  totals: Record<ExpenseKind, number>
  limitCents: number
  /** A régua fina (8px) do resumo dos Gastos. */
  thin?: boolean
}

/**
 * Régua do limite: a barra é o Limite; cada tipo ocupa a sua fatia e o vazio é o Restante.
 * Se o gasto passa do Limite, as fatias se dividem pelo gasto e não sobra vazio.
 */
export function LimitRuler({ totals, limitCents, thin }: LimitRulerProps) {
  const spent = EXPENSE_KINDS.reduce((sum, kind) => sum + Math.max(0, totals[kind]), 0)
  const whole = Math.max(limitCents, spent)
  return (
    <div
      role="img"
      aria-label="Régua do limite"
      className={cn("flex w-full gap-[2px] overflow-hidden rounded-full bg-track", thin ? "h-2" : "h-3.5")}
    >
      {EXPENSE_KINDS.filter((kind) => totals[kind] > 0).map((kind) => (
        <span
          key={kind}
          data-kind={kind}
          className={cn("block h-full", KIND_COLOR[kind])}
          style={{ width: `${(totals[kind] / whole) * 100}%` }}
        />
      ))}
    </div>
  )
}
