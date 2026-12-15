import { keepPreviousData, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { ChartPie, ChevronLeft, ChevronRight, type LucideIcon, Plus, Receipt, Scale } from "lucide-react"
import { ThemeProvider } from "next-themes"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { type Api, apiKey, UNAUTHORIZED_EVENT } from "@/api/client"
import { Analysis } from "@/Analysis"
import { ApiKeyForm } from "@/ApiKeyForm"
import { Balance } from "@/Balance"
import { Expenses } from "@/Expenses"
import { EntryDialog, SEG_LIST, SEG_TRIGGER, type EntryTarget } from "@/EntryDialog"
import { Card } from "@/components/ui/card"
import { Toaster } from "@/components/ui/sonner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ThemeSwitch } from "@/ThemeSwitch"
import { useMediaQuery } from "@/lib/use-media-query"
import { cn, currentMonth, monthLabel, shiftMonth } from "@/lib/utils"

const WIDE = "(min-width: 1024px)"

export default function App({ api }: { api: Api }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  )
  const [hasKey, setHasKey] = useState(() => apiKey.get() !== null)
  const wide = useMediaQuery(WIDE)

  useEffect(() => {
    const forget = () => setHasKey(false)
    window.addEventListener(UNAUTHORIZED_EVENT, forget)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, forget)
  }, [])

  function save(key: string) {
    apiKey.set(key)
    queryClient.clear()
    setHasKey(true)
  }

  // Acima da barra de baixo no celular e no tablet; no canto de baixo na tela larga.
  const offset = { bottom: wide ? 28 : 104 }
  return (
    <ThemeProvider attribute="class" storageKey="bk-theme" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        {hasKey ? <Screen api={api} /> : <ApiKeyForm onSave={save} />}
        <Toaster position="bottom-center" offset={offset} mobileOffset={offset} />
      </QueryClientProvider>
    </ThemeProvider>
  )
}

function monthFromUrl(): string {
  const month = new URLSearchParams(window.location.search).get("m")
  return month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : currentMonth()
}

const TABS = [
  ["balance", "Balanço"],
  ["expenses", "Gastos"],
  ["analysis", "Análise"],
] as const

const WIDE_TABS = [
  ["month", "Mês"],
  ["analysis", "Análise"],
] as const

const TAB_ICONS: Record<string, LucideIcon> = { balance: Scale, expenses: Receipt, analysis: ChartPie }

/** Na tela larga, Balanço e Gastos viram a aba Mês; na estreita, Mês volta a ser Balanço. */
function fitTab(tab: string, wide: boolean): string {
  if (wide) return tab === "balance" || tab === "expenses" ? "month" : tab
  return tab === "month" ? "balance" : tab
}

/** Se a página já rolou: o cabeçalho só ganha a borda de baixo depois de rolar. */
function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4)
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])
  return scrolled
}

function Screen({ api }: { api: Api }) {
  const [month, setMonth] = useState(monthFromUrl)
  const [tab, setTab] = useState("balance")
  const [adding, setAdding] = useState<EntryTarget | null>(null)
  const wide = useMediaQuery(WIDE)
  const scrolled = useScrolled()
  const fitted = fitTab(tab, wide)
  if (fitted !== tab) setTab(fitted)
  const view = useQuery({
    queryKey: ["month", month],
    queryFn: async () => {
      const { data } = await api.GET("/api/months/{month}", {
        params: { path: { month } },
      })
      if (!data) throw new Error(`GET /api/months/${month} failed`)
      return data
    },
    placeholderData: keepPreviousData,
  })

  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: async () => (await api.GET("/api/categories")).data || [],
  })

  const categoryList = categories.data || []

  useEffect(() => {
    if (view.isError) toast.error(`Não foi possível carregar ${monthLabel(month)}`)
  }, [view.isError, month])

  function go(delta: number) {
    const next = shiftMonth(month, delta)
    window.history.replaceState(null, "", `?m=${next}`)
    setMonth(next)
  }

  function changeTab(next: string) {
    setTab(next)
    window.scrollTo({ top: 0 })
  }

  return (
    <Tabs value={tab} onValueChange={changeTab} className="min-h-svh gap-0">
      <header
        className={cn(
          "sticky top-0 z-20 flex items-center gap-1 border-b px-2 pt-[calc(env(safe-area-inset-top)+6px)] pb-1.5 backdrop-blur-[14px] transition-colors duration-200 [background:color-mix(in_oklab,var(--background)_86%,transparent)]",
          "lg:h-[68px] lg:gap-4 lg:border-border lg:px-8 lg:py-2.5",
          scrolled ? "border-border" : "border-transparent",
        )}
      >
        <div className="hidden items-center gap-2.5 font-display text-lg leading-none font-bold text-primary lg:flex" translate="no">
          <img src="/apple-touch-icon.png?v=1" alt="" className="size-8 rounded-[22%]" />
          buck-kit
        </div>
        <div className="mr-auto flex items-center gap-0.5 lg:mx-auto">
          <MonthButton label="Mês anterior" icon={ChevronLeft} onClick={() => go(-1)} />
          <div aria-live="polite" className="min-w-[8.5ch] text-center font-display text-lg leading-none font-semibold lg:min-w-[11ch]">
            {monthLabel(month)}
          </div>
          <MonthButton label="Próximo mês" icon={ChevronRight} onClick={() => go(1)} />
        </div>
        {wide && (
          <TabsList aria-label="Seções" className={SEG_LIST}>
            {WIDE_TABS.map(([value, label]) => (
              <TabsTrigger key={value} value={value} className={SEG_TRIGGER}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        )}
        <ThemeSwitch />
      </header>

      {!wide && <BottomBar tab={tab} onAdd={() => setAdding({ entity: "expense", kind: "one_off" })} />}

      <main className="mx-auto w-full max-w-[1240px] px-5 pt-2 pb-[calc(112px+env(safe-area-inset-bottom))] sm:px-8 sm:pt-4 lg:pt-8 lg:pb-12">
        {view.data ? (
          <>
            {wide && (
              <TabsContent value="month" className="grid grid-cols-[400px_minmax(0,1fr)] items-start gap-12 text-base">
                <Balance api={api} month={month} view={view.data} />
                <Expenses api={api} month={month} view={view.data} categories={categoryList} unified />
              </TabsContent>
            )}
            <TabsContent value="balance" className="text-base">
              <Balance api={api} month={month} view={view.data} />
            </TabsContent>
            <TabsContent value="expenses" className="text-base">
              <Expenses api={api} month={month} view={view.data} categories={categoryList} />
            </TabsContent>
            <TabsContent value="analysis" className="text-base">
              <Analysis api={api} month={month} categories={categoryList} />
            </TabsContent>
          </>
        ) : (
          <LoadingSkeleton />
        )}
      </main>

      <EntryDialog
        api={api}
        month={month}
        target={adding}
        categories={categoryList}
        onClose={() => setAdding(null)}
      />
    </Tabs>
  )
}

function MonthButton({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid size-11 place-items-center rounded-xl text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <Icon aria-hidden className="size-[22px]" />
    </button>
  )
}

/** Pílula de vidro flutuante com as três abas, o indicador que desliza e o "+" redondo de novo gasto. */
function BottomBar({ tab, onAdd }: { tab: string; onAdd: () => void }) {
  const index = Math.max(0, TABS.findIndex(([value]) => value === tab))
  return (
    <nav
      aria-label="Navegação"
      className="pointer-events-none fixed inset-x-3.5 bottom-[max(14px,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-[480px] items-center gap-2.5"
    >
      <TabsList className="glass pointer-events-auto relative grid h-auto flex-1 grid-cols-3 rounded-full p-[5px] group-data-horizontal/tabs:h-auto">
        <span
          aria-hidden
          className="absolute inset-y-[5px] left-[5px] w-[calc((100%-10px)/3)] rounded-full transition-transform duration-[380ms] ease-[cubic-bezier(.3,1.3,.5,1)] [background:color-mix(in_oklab,var(--primary)_13%,transparent)]"
          style={{ transform: `translateX(${index * 100}%)` }}
        />
        {TABS.map(([value, label]) => {
          const Icon = TAB_ICONS[value]
          return (
            <TabsTrigger
              key={value}
              value={value}
              className="group/bar z-[1] h-[54px] flex-col gap-[3px] rounded-full border-0 text-[11px] font-medium tracking-[.01em] text-muted-foreground transition-colors duration-200 outline-none hover:text-muted-foreground focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-ring data-active:bg-transparent! data-active:font-semibold data-active:text-primary data-active:shadow-none! dark:data-active:border-transparent dark:data-active:text-primary"
            >
              <Icon aria-hidden className="size-[22px]! transition-transform duration-150 ease-(--ease-out) group-active/bar:scale-90" />
              {label}
            </TabsTrigger>
          )
        })}
      </TabsList>
      <button
        type="button"
        aria-label="Novo gasto"
        onClick={onAdd}
        className="pointer-events-auto grid size-16 flex-none place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_12px_28px_-12px_color-mix(in_oklab,var(--primary)_90%,transparent),inset_0_1px_0_rgb(255_255_255/.25)] transition-transform duration-150 ease-(--ease-out) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[.93]"
      >
        <Plus aria-hidden strokeWidth={2.4} className="size-[26px]" />
      </button>
    </nav>
  )
}

function Skel({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-md bg-secondary ${className}`} />
}

function LoadingSkeleton() {
  return (
    <div aria-busy="true" aria-label="Carregando" className="flex flex-col gap-8">
      <div className="grid items-end gap-5 sm:grid-cols-[1fr_340px] sm:gap-10">
        <div>
          <Skel className="h-4 w-56" />
          <Skel className="mt-3 h-[70px] w-80 max-w-full" />
          <Skel className="mt-6 h-4 w-full rounded-full" />
        </div>
        <Card className="flex flex-col gap-3 p-5 ring-border">
          <Skel className="h-4 w-full" />
          <Skel className="h-4 w-full" />
          <Skel className="h-4 w-full" />
          <Skel className="h-4 w-2/3" />
        </Card>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        {["fixed", "variable"].map((list) => (
          <Card key={list} className="p-5 ring-border">
            <Skel className="h-5 w-40" />
            <Skel className="mt-4 h-4 w-full" />
          </Card>
        ))}
      </div>
    </div>
  )
}
