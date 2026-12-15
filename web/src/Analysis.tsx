import { useQuery } from "@tanstack/react-query"
import { useEffect, useState, type ReactNode } from "react"
import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, XAxis, YAxis, type TooltipValueType } from "recharts"
import { toast } from "sonner"

import type { Api, Schemas } from "@/api/client"
import { LEGEND } from "@/Balance"
import { Card } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SEG_LIST, SEG_TRIGGER } from "@/EntryDialog"
import { KindDot } from "@/LimitRuler"
import { cn, formatMoney, monthLabel, monthName, monthShort, shiftMonth } from "@/lib/utils"

type Trend = Schemas["MonthTrend"]
type AnalysisProps = { api: Api; month: string; categories: Schemas["Category"][] }

const PERIODS = [
  ["6", "6M"],
  ["12", "12M"],
  ["24", "24M"],
  ["120", "Tudo"],
] as const

const SPENT_CHART: ChartConfig = {
  recurring: { label: "Recorrente", color: "var(--rec)" },
  installment: { label: "Parcelas", color: "var(--par)" },
  one_off: { label: "Pontual", color: "var(--pon)" },
  estimate: { label: "Estimativas", color: "var(--est)" },
  planned: { label: "Planejado", color: "var(--surface-2)" },
  limit: { label: "Limite", color: "var(--foreground)" },
}

const SAVINGS_CHART: ChartConfig = {
  saved: { label: "Poupado", color: "var(--ring)" },
  goal: { label: "Meta de poupança", color: "var(--foreground)" },
}

/** Entradas − gasto − planejado: o que realmente sobrou no mês. */
function saved(summary: Schemas["MonthSummary"]): number {
  return summary.income_cents - summary.spent_cents - summary.planned_cents
}

function useTrends(api: Api, to: string, months: number) {
  return useQuery({
    queryKey: ["trends", to, months],
    queryFn: async () => {
      const { data } = await api.GET("/api/trends", { params: { query: { to, months } } })
      if (!data) throw new Error(`GET /api/trends?to=${to} failed`)
      return data
    },
  })
}

export function Analysis({ api, month, categories }: AnalysisProps) {
  const [period, setPeriod] = useState("12")
  const [choice, setChoice] = useState({ from: month, compare: shiftMonth(month, -1) })
  const compareMonth = choice.from === month ? choice.compare : shiftMonth(month, -1)
  const series = useTrends(api, month, Number(period))
  const compared = useTrends(api, compareMonth, 1)

  const failed = series.isError || compared.isError
  useEffect(() => {
    if (failed) toast.error("Não foi possível carregar a análise")
  }, [failed])

  if (!series.data) return null
  if (series.data.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-input p-8 text-center">
        <div className="font-display text-lg font-semibold">Sem lançamentos ainda</div>
        <div className="mt-1 text-sm text-muted-foreground">
          Os gráficos aparecem assim que houver entradas ou gastos até este mês.
        </div>
      </div>
    )
  }

  const current = series.data.find((trend) => trend.month === month)
  const label = (id: number) => {
    const category = categories.find((c) => c.id === id)
    return `${category?.emoji || "❔"} ${category?.name ?? ""}`.trim()
  }

  return (
    <section aria-label="Análise" className="flex flex-col gap-4 pt-2 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:pt-0">
      <WhereCard month={month} trend={current} label={label} />
      <CompareCard
        month={month}
        compareMonth={compareMonth}
        onCompare={(compare) => setChoice({ from: month, compare })}
        before={compared.data?.[0]}
        after={current}
        label={label}
      />
      <div className="flex items-center gap-3 lg:col-span-2">
        <Tabs value={period} onValueChange={setPeriod}>
          <TabsList aria-label="Período dos gráficos" className={SEG_LIST}>
            {PERIODS.map(([value, text]) => (
              <TabsTrigger key={value} value={value} className={SEG_TRIGGER}>
                {text}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <span className="text-sm text-muted-foreground">período dos gráficos abaixo</span>
      </div>
      <SpentCard month={month} series={series.data} />
      <SavingsCard month={month} series={series.data} current={current} />
    </section>
  )
}

function ChartCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="gap-3 rounded-[14px] border border-border px-4 py-[18px] text-base ring-0">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  )
}

type Label = (categoryId: number) => string

/** Linha do tooltip dos gráficos: o nome da série e o valor em reais; série zerada não aparece. */
export function moneyTooltip(config: ChartConfig) {
  return (value: TooltipValueType | undefined, name: string | number | undefined) =>
    Number(value) === 0 ? null : (
      <>
        <span className="text-muted-foreground">{config[String(name)]?.label || name}</span>
        <span className="ml-auto font-medium text-foreground tabular-nums">{formatMoney(Number(value))}</span>
      </>
    )
}

const PIE_COLORS = [
  "var(--rec)",
  "var(--par)",
  "var(--pon)",
  "var(--ring)",
  "color-mix(in oklab, var(--rec) 50%, white)",
  "color-mix(in oklab, var(--par) 50%, white)",
  "color-mix(in oklab, var(--pon) 50%, white)",
]
const OTHERS_FILL = "var(--est)"

type Slice = { id: number | null; name: string; cents: number; fill: string }

/** Fatias da pizza: as 7 maiores categorias com cor própria e o resto somado em "Outras" (id null), cinza. Estorno fica de fora. */
export function pieSlices(rows: Trend["categories"], label: Label): Slice[] {
  const positive = rows.filter((row) => row.cents > 0).sort((a, b) => b.cents - a.cents)
  const slices: Slice[] = positive
    .slice(0, PIE_COLORS.length)
    .map((row, i) => ({ id: row.category_id, name: label(row.category_id), cents: row.cents, fill: PIE_COLORS[i] }))
  const rest = positive.slice(PIE_COLORS.length).reduce((sum, row) => sum + row.cents, 0)
  return rest > 0 ? [...slices, { id: null, name: "Outras", cents: rest, fill: OTHERS_FILL }] : slices
}

function WhereCard({ month, trend, label }: { month: string; trend?: Trend; label: Label }) {
  const [active, setActive] = useState<number | null>(null)
  const rows = trend?.categories ?? []
  const total = rows.reduce((sum, row) => sum + row.cents, 0)
  const slices = pieSlices(rows, label)
  const fill = (id: number) => slices.find((slice) => slice.id === id)?.fill || OTHERS_FILL
  const share = (cents: number) => (total > 0 ? `${Math.round((cents / total) * 100)}%` : "—")
  const focused = active === null ? undefined : slices[active]
  return (
    <ChartCard title="Onde foi o dinheiro">
      <div className="-mt-2 text-sm text-muted-foreground">
        {monthLabel(month)} · {formatMoney(total)} com o planejado
      </div>
      <div className="grid items-center gap-4 sm:grid-cols-[176px_minmax(0,1fr)] sm:gap-6">
        <div className="relative mx-auto size-44">
          <ChartContainer config={{}} className="aspect-square size-44">
            <PieChart>
              <Pie
                data={slices}
                dataKey="cents"
                nameKey="name"
                innerRadius={52}
                outerRadius={84}
                startAngle={90}
                endAngle={-270}
                stroke="var(--card)"
                strokeWidth={2}
                isAnimationActive={false}
                onMouseEnter={(_, index) => setActive(index)}
                onMouseLeave={() => setActive(null)}
              >
                {slices.map((slice, i) => (
                  <Cell
                    key={String(slice.id)}
                    fill={slice.fill}
                    className="transition-opacity duration-150"
                    opacity={active === null || active === i ? 1 : 0.35}
                  />
                ))}
              </Pie>
            </PieChart>
          </ChartContainer>
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
            <b className="font-display text-[1.0625rem] leading-[1.15] font-bold tracking-[-0.02em] tabular-nums">
              {formatMoney(focused ? focused.cents : total)}
            </b>
            <span className="text-xs text-muted-foreground">
              {focused ? `${focused.name} · ${share(focused.cents)}` : "no mês"}
            </span>
          </div>
        </div>
        <ul className="flex flex-col gap-[9px]">
          {rows.map((row) => (
            <li key={row.category_id} className="flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <i
                  aria-hidden
                  className="inline-block size-2.5 shrink-0 rounded-full"
                  style={{ background: fill(row.category_id) }}
                />
                <span className="truncate">{label(row.category_id)}</span>
              </span>
              <span className="whitespace-nowrap tabular-nums">
                {formatMoney(row.cents)} <span className="text-muted-foreground">· {share(row.cents)}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </ChartCard>
  )
}

function Variation({ before, after }: { before: number; after: number }) {
  const delta = after - before
  const [color, text] =
    delta > 0
      ? ["text-destructive", `▲ +${formatMoney(delta)}`]
      : delta < 0
        ? ["text-positive", `▼ ${formatMoney(delta)}`]
        : ["text-muted-foreground", formatMoney(0)]
  return <span className={cn("text-sm font-medium whitespace-nowrap tabular-nums", color)}>{text}</span>
}

type CompareCardProps = {
  month: string
  compareMonth: string
  onCompare: (month: string) => void
  before?: Trend
  after?: Trend
  label: Label
}

function CompareCard({ month, compareMonth, onCompare, before, after, label }: CompareCardProps) {
  const cents = (trend: Trend | undefined, id: number) =>
    trend?.categories.find((c) => c.category_id === id)?.cents ?? 0
  const ids = [...new Set([...(before?.categories ?? []), ...(after?.categories ?? [])].map((c) => c.category_id))]
  const rows = ids
    .map((id) => ({ id, before: cents(before, id), after: cents(after, id) }))
    .filter((row) => row.after !== row.before)
    .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before))
  const total = (trend?: Trend) => trend?.categories.reduce((sum, c) => sum + c.cents, 0) ?? 0
  const options = Array.from({ length: 24 }, (_, i) => shiftMonth(month, -1 - i))
  return (
    <ChartCard
      title="Comparado a"
      action={
        <Select value={compareMonth} onValueChange={onCompare}>
          <SelectTrigger
            aria-label="Mês de comparação"
            className="w-auto rounded-[11px] border-input bg-card pr-2.5 pl-3 font-medium data-[size=default]:h-9 dark:bg-card dark:hover:bg-card"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {monthLabel(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      <ul className="grid sm:grid-cols-2 sm:gap-x-6">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 border-b border-border/70 py-[9px]">
            <span className="min-w-0">
              <span className="block text-sm">{label(row.id)}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                {formatMoney(row.before)} → {formatMoney(row.after)}
              </span>
            </span>
            <Variation before={row.before} after={row.after} />
          </li>
        ))}
        <li className="flex items-center justify-between gap-3 pt-3 font-semibold sm:col-span-2">
          <span className="text-sm">
            Total
            <span className="block text-xs font-normal text-muted-foreground tabular-nums">
              {formatMoney(total(before))} → {formatMoney(total(after))}
            </span>
          </span>
          <Variation before={total(before)} after={total(after)} />
        </li>
      </ul>
    </ChartCard>
  )
}

/** Rótulo do eixo em milhares de reais: 1_230_000 centavos → "12k". */
export const reais = (cents: number) => `${Math.round(cents / 100_000)}k`

/** Cor da barra da Poupança: vermelho quando negativo, verde quando bateu a meta, roxo abaixo dela. */
export function savingsColor(saved: number, goal: number): string {
  if (saved < 0) return "var(--destructive)"
  return saved >= goal ? "var(--positive)" : "var(--color-saved)"
}

function SpentCard({ month, series }: { month: string; series: Trend[] }) {
  const data = series.map((trend) => ({
    label: monthShort(trend.month),
    ...trend.kinds,
    planned: trend.summary.planned_cents,
    limit: trend.summary.limit_cents,
  }))
  return (
    <ChartCard title="Gasto mês a mês">
      <div className="-mt-2 text-sm text-muted-foreground">
        {series.length} meses até {monthLabel(month)}
      </div>
      <ChartContainer config={SPENT_CHART} className="aspect-auto h-52 w-full">
        <ComposedChart data={data}>
          <defs>
            <pattern id="est-hatch" width="6" height="6" patternTransform="rotate(-45)" patternUnits="userSpaceOnUse">
              <rect width="3" height="6" fill="var(--color-estimate)" />
            </pattern>
          </defs>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} />
          <YAxis tickFormatter={reais} tickLine={false} axisLine={false} width={32} />
          <ChartTooltip cursor={false} content={<ChartTooltipContent formatter={moneyTooltip(SPENT_CHART)} />} />
          {LEGEND.map(([kind]) => (
            <Bar
              key={kind}
              dataKey={kind}
              stackId="spent"
              fill={kind === "estimate" ? "url(#est-hatch)" : `var(--color-${kind})`}
            />
          ))}
          <Bar
            dataKey="planned"
            stackId="spent"
            fill="var(--color-planned)"
            stroke="var(--est)"
            strokeDasharray="3 2"
          />
          <Line dataKey="limit" stroke="var(--color-limit)" strokeWidth={2} strokeDasharray="5 4" dot={false} />
        </ComposedChart>
      </ChartContainer>
      <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground">
        {LEGEND.map(([kind, text]) => (
          <span key={kind} className="flex items-center gap-1.5">
            <KindDot kind={kind} />
            {text}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <i aria-hidden className="inline-block size-2.5 rounded-full border border-dashed border-est bg-surface-2" />
          Planejado
        </span>
        <span className="flex items-center gap-1.5">
          <Dash />
          Limite
        </span>
      </div>
    </ChartCard>
  )
}

function SavingsCard({ month, series, current }: { month: string; series: Trend[]; current?: Trend }) {
  const data = series.map((trend) => ({
    label: monthShort(trend.month),
    saved: saved(trend.summary),
    goal: trend.summary.savings_goal_cents,
  }))
  return (
    <ChartCard title="Poupança">
      <div className="-mt-2 text-sm text-muted-foreground">
        Poupado em {monthName(month)}:{" "}
        <b className="text-foreground">{formatMoney(current ? saved(current.summary) : 0)}</b> (meta{" "}
        {formatMoney(current?.summary.savings_goal_cents ?? 0)})
      </div>
      <ChartContainer config={SAVINGS_CHART} className="aspect-auto h-52 w-full">
        <ComposedChart data={data}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} />
          <YAxis tickFormatter={reais} tickLine={false} axisLine={false} width={32} />
          <ChartTooltip cursor={false} content={<ChartTooltipContent formatter={moneyTooltip(SAVINGS_CHART)} />} />
          <Bar dataKey="saved" radius={3}>
            {data.map((point) => (
              <Cell key={point.label} fill={savingsColor(point.saved, point.goal)} />
            ))}
          </Bar>
          <Line dataKey="goal" stroke="var(--color-goal)" strokeWidth={2} strokeDasharray="5 4" dot={false} />
        </ComposedChart>
      </ChartContainer>
      <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Dash />
          Meta de poupança
        </span>
        <span>Entradas − gasto − planejado. Verde quando bateu a meta.</span>
      </div>
    </ChartCard>
  )
}

/** Traço da linha tracejada (Limite, Meta) na legenda. */
function Dash() {
  return <i aria-hidden className="inline-block w-3.5 border-t-2 border-dashed border-foreground" />
}
