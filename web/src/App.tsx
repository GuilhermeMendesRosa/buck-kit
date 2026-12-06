import { keepPreviousData, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { ChartPie, type LucideIcon, Receipt, Scale } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { type Api, apiKey, UNAUTHORIZED_EVENT } from "@/api/client"
import { Analysis } from "@/Analysis"
import { ApiKeyForm } from "@/ApiKeyForm"
import { Balance } from "@/Balance"
import { Expenses } from "@/Expenses"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Toaster } from "@/components/ui/sonner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useMediaQuery } from "@/lib/use-media-query"
import { cn, currentMonth, monthLabel, shiftMonth } from "@/lib/utils"

export default function App({ api }: { api: Api }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  )
  const [hasKey, setHasKey] = useState(() => apiKey.get() !== null)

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

  return (
    <QueryClientProvider client={queryClient}>
      {hasKey ? <Screen api={api} /> : <ApiKeyForm onSave={save} />}
      <Toaster theme="light" position="bottom-right" />
    </QueryClientProvider>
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

function Screen({ api }: { api: Api }) {
  const [month, setMonth] = useState(monthFromUrl)
  const [tab, setTab] = useState("balance")
  const wide = useMediaQuery("(min-width: 1024px)")
  const fitted = fitTab(tab, wide)
  if (fitted !== tab) setTab(fitted)
  const tabs = wide ? WIDE_TABS : TABS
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

  useEffect(() => {
    if (view.isError) toast.error(`Não foi possível carregar ${monthLabel(month)}`)
  }, [view.isError, month])

  function go(delta: number) {
    const next = shiftMonth(month, delta)
    window.history.replaceState(null, "", `?m=${next}`)
    setMonth(next)
  }

  return (
    <Tabs value={tab} onValueChange={setTab} className="min-h-svh gap-0">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-3 pt-[env(safe-area-inset-top)] pb-4 sm:h-16 sm:flex-nowrap sm:border-b sm:border-border sm:px-8 sm:pb-0">
        <div className="hidden items-center gap-2 font-display text-lg font-bold text-primary sm:flex">
          <img src="/apple-touch-icon.png?v=1" alt="" className="size-8 rounded-[22%]" />
          buck-kit
        </div>
        <div className="flex w-full items-center justify-between gap-1 sm:w-auto">
          <Button variant="ghost" size="icon-lg" aria-label="Mês anterior" onClick={() => go(-1)}>
            ‹
          </Button>
          <div className="text-center font-display text-lg font-semibold sm:w-40">
            {monthLabel(month)}
          </div>
          <Button variant="ghost" size="icon-lg" aria-label="Próximo mês" onClick={() => go(1)}>
            ›
          </Button>
        </div>
        <NavTabs tabs={tabs} className="hidden h-10 w-88 sm:flex" />
      </header>

      <nav
        aria-label="Navegação"
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-card/95 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur sm:hidden"
      >
        <NavTabs tabs={tabs} bar className="w-full bg-transparent p-0 group-data-horizontal/tabs:h-16" />
      </nav>

      <main className={cn("mx-auto w-full px-5 pt-2 pb-[calc(9rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-8 sm:pb-8", wide ? "max-w-7xl" : "max-w-5xl")}>
        {view.data ? (
          <>
            {wide && (
              <TabsContent value="month" className="grid items-start gap-8 lg:grid-cols-[460px_1fr]">
                <Balance api={api} month={month} view={view.data} compact />
                <Expenses api={api} month={month} view={view.data} categories={categories.data || []} unified />
              </TabsContent>
            )}
            <TabsContent value="balance">
              <Balance api={api} month={month} view={view.data} />
            </TabsContent>
            <TabsContent value="expenses">
              <Expenses api={api} month={month} view={view.data} categories={categories.data || []} />
            </TabsContent>
            <TabsContent value="analysis">
              <Analysis api={api} month={month} categories={categories.data || []} />
            </TabsContent>
          </>
        ) : (
          <LoadingSkeleton />
        )}
      </main>
    </Tabs>
  )
}

function NavTabs({
  tabs,
  className,
  bar = false,
}: {
  tabs: typeof TABS | typeof WIDE_TABS
  className: string
  bar?: boolean
}) {
  return (
    <TabsList className={bar ? className : `border border-border bg-card ${className}`}>
      {tabs.map(([value, label]) => (
        <HeaderTab key={value} value={value} icon={bar ? TAB_ICONS[value] : undefined}>
          {label}
        </HeaderTab>
      ))}
    </TabsList>
  )
}

function HeaderTab({ value, icon: Icon, children }: { value: string; icon?: LucideIcon; children: string }) {
  if (Icon) {
    return (
      <TabsTrigger
        value={value}
        className="h-16 flex-col gap-1 border-0 text-sm font-medium text-muted-foreground outline-none [-webkit-tap-highlight-color:transparent] hover:text-muted-foreground focus-visible:ring-0 focus-visible:outline-none data-active:bg-transparent! data-active:text-primary data-active:shadow-none! data-active:hover:text-primary"
      >
        <span className="rounded-full px-5 py-1 [[data-state=active]_&]:bg-secondary">
          <Icon aria-hidden className="size-6" />
        </span>
        {children}
      </TabsTrigger>
    )
  }
  return (
    <TabsTrigger
      value={value}
      className="data-active:bg-secondary data-active:font-semibold data-active:text-primary data-active:shadow-none"
    >
      {children}
    </TabsTrigger>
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
