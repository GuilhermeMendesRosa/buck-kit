import "@testing-library/jest-dom/vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import { moneyTooltip, pieSlices, reais, savingsColor } from "./Analysis"
import App from "./App"
import { createApi, type Schemas } from "./api/client"

// Dados de exemplo (fictícios).
const december: Schemas["MonthView"] = {
  month: "2026-12",
  summary: {
    income_cents: 1_230_000,
    fixed_income_cents: 820_000,
    released_cents: 410_000,
    savings_goal_cents: 930_000,
    limit_cents: 300_000,
    spent_cents: 245_090,
    planned_cents: 0,
    remaining_cents: 54_910,
  },
  incomes: [
    { id: 1, name: "Salário", amount_cents: 820_000, kind: "fixed", start_month: "2024-08", released_cents: 0 },
    {
      id: 2, name: "13º salário", amount_cents: 410_000, kind: "variable", month: "2026-12", date: "2026-12-18",
      released_cents: 410_000,
    },
  ],
  expenses: [],
}

const emptyMonth = (month: string): Schemas["MonthView"] => ({
  month,
  summary: {
    income_cents: 0, fixed_income_cents: 0, released_cents: 0, savings_goal_cents: 0, limit_cents: 0,
    spent_cents: 0, planned_cents: 0, remaining_cents: 0,
  },
  incomes: [],
  expenses: [],
})

const categories: Schemas["Category"][] = [
  { id: 6, emoji: "🛒", name: "Mercado" },
  { id: 17, emoji: "❔", name: "Outros" },
]

type Call = { method: string; path: string; search: string; body: unknown; authorization: string | null }
type Reply = [status: number, body?: unknown]
type Route = unknown | ((body: unknown, search: string) => Reply)

/** Servidor falso: rotas "MÉTODO /caminho" → corpo (200) ou função que devolve [status, corpo]. */
function fakeServer(routes: Record<string, Route>) {
  const calls: Call[] = []
  const fetchStub = async (request: Request) => {
    const url = new URL(request.url)
    const text = await request.text()
    const body = text ? JSON.parse(text) : undefined
    calls.push({
      method: request.method, path: url.pathname, search: url.search, body,
      authorization: request.headers.get("authorization"),
    })
    const route = routes[`${request.method} ${url.pathname}`] ?? routes[`GET ${url.pathname}`]
    const [status, json]: Reply =
      typeof route === "function" ? (route as (b: unknown, q: string) => Reply)(body, url.search) : [200, route]
    return new Response(json === undefined ? null : JSON.stringify(json), {
      status,
      headers: { "content-type": "application/json" },
    })
  }
  return { api: createApi(fetchStub as typeof fetch), calls }
}

function renderApp(routes: Record<string, Route>) {
  const server = fakeServer({ "GET /api/categories": categories, ...routes })
  render(<App api={server.api} />)
  return server
}

// O Checkbox do Radix mede o tamanho com ResizeObserver, que o jsdom não tem.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// O jsdom não tem matchMedia: a tela começa estreita (<1024px) e `setWide` troca a largura.
let wide = false
const mediaListeners = new Set<() => void>()
function setWide(value: boolean) {
  wide = value
  act(() => mediaListeners.forEach((listener) => listener()))
}

beforeEach(() => {
  wide = false
  mediaListeners.clear()
  window.matchMedia = ((query: string) => ({
    get matches() {
      return wide && query === "(min-width: 1024px)"
    },
    addEventListener: (_: string, listener: () => void) => query === "(min-width: 1024px)" && mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
    // o next-themes usa a API antiga para acompanhar o tema do sistema
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2026, 11, 3, 10, 0))
  window.history.replaceState(null, "", "/?m=2026-12")
  localStorage.setItem("buck-kit.apiKey", "test-key")
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
})

describe("API key", () => {
  it("manda a key salva em todo request", async () => {
    const server = renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(server.calls.length).toBeGreaterThan(0)
    expect(server.calls.every((c) => c.authorization === "Bearer test-key")).toBe(true)
  })

  it("pede a key quando não tem uma salva e guarda a digitada", async () => {
    localStorage.clear()
    const user = userEvent.setup()
    const server = renderApp({ "GET /api/months/2026-12": december })

    expect(server.calls).toHaveLength(0)
    const entrar = screen.getByRole("button", { name: "Entrar" })
    expect(entrar).toBeDisabled()
    await user.type(screen.getByLabelText("API key"), "  nova-key  ")
    await user.click(entrar)

    expect(await screen.findByText(/Ainda dá pra gastar/)).toBeInTheDocument()
    expect(localStorage.getItem("buck-kit.apiKey")).toBe("nova-key")
    expect(server.calls.at(-1)?.authorization).toBe("Bearer nova-key")
  })

  it("não salva key em branco", async () => {
    localStorage.clear()
    const user = userEvent.setup()
    renderApp({})

    await user.type(screen.getByLabelText("API key"), "   {Enter}")

    expect(localStorage.getItem("buck-kit.apiKey")).toBeNull()
    expect(screen.getByRole("button", { name: "Entrar" })).toBeInTheDocument()
  })

  it("volta a pedir a key quando a API responde 401", async () => {
    renderApp({ "GET /api/months/2026-12": () => [401] as Reply })

    expect(await screen.findByLabelText("API key")).toBeInTheDocument()
    expect(localStorage.getItem("buck-kit.apiKey")).toBeNull()
  })
})

describe("Balanço", () => {
  /** Abre o "+" de Entradas e, se pedido, troca para a aba Variável. */
  const newIncome = async (user: ReturnType<typeof userEvent.setup>, kind: "Fixa" | "Variável" = "Fixa") => {
    await user.click(screen.getByRole("button", { name: "Adicionar entrada" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    if (kind === "Variável") await user.click(within(dialog).getByRole("tab", { name: "Variável" }))
    return dialog
  }

  it("mostra o balanço do mês da URL", async () => {
    renderApp({ "GET /api/months/2026-12": december })

    expect(screen.getByText("Dezembro/26")).toBeInTheDocument()
    expect(await screen.findByText(/Ainda dá pra gastar/)).toHaveTextContent(
      "Ainda dá pra gastar em dezembro",
    )
    expect(screen.getByLabelText("R$ 549,10")).toHaveTextContent(/^R\$ 549,10$/)
    expect(screen.getByLabelText("R$ 549,10").lastChild).toHaveTextContent(",10")
    expect(screen.getByText("Entradas fixas", { selector: "span" }).nextSibling).toHaveTextContent("R$ 8.200,00")
    expect(screen.getAllByText("R$ 9.300,00").length).toBeGreaterThan(0)
    expect(screen.getByRole("button", { name: /^A conta do mês/ })).toHaveTextContent("Limite R$ 3.000,00")
    expect(screen.getByText("R$ 2.450,90")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Editar Salário" })).toHaveTextContent("Fixadesde Ago/24")
    expect(screen.getByRole("button", { name: "Editar 13º salário" })).toHaveTextContent("Variável18/12 · R$ 4.100,00 pro limite")
    expect(screen.getByText(/Ainda dá pra gastar/)).toHaveClass("text-white/82")
    expect(screen.getByText(",10")).toHaveClass("text-white/78")
    expect(screen.getByText(/dias que faltam/)).toHaveClass("text-white/82")
    expect(screen.getByText("Limite", { selector: "span" }).parentElement).toHaveClass("font-semibold")
    expect(screen.getByText("Entradas fixas", { selector: "span" }).parentElement).not.toHaveClass("font-semibold")
  })

  it("mostra o por dia e o ritmo só no mês corrente", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/months/2026-12": december,
      "GET /api/months/2027-01": { ...december, month: "2027-01" },
    })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(screen.getByText(/por dia nos 29 dias que faltam/)).toHaveTextContent(
      "Dá R$ 18,93 por dia nos 29 dias que faltam.",
    )
    const marker = screen.getByText("hoje, 3/12")
    // meio do dia 3 de 31: (3 − 0,5) / 31
    expect(marker.style.left).toBe(`${(2.5 / 31) * 100}%`)
    expect((marker.previousElementSibling as HTMLElement).style.left).toBe(`${(2.5 / 31) * 100}%`)
    expect(screen.getByText(/do mês corrido/)).toHaveTextContent("Você usou 82% do limite com 10% do mês corrido.")

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))
    await screen.findByText("Janeiro/27")
    await waitFor(() => expect(screen.queryByText(/dias que faltam/)).not.toBeInTheDocument())
    expect(screen.queryByText(/hoje,/)).not.toBeInTheDocument()
    expect(screen.queryByText(/do mês corrido/)).not.toBeInTheDocument()
  })

  it("limite estourado avisa quanto passou", async () => {
    const over = { ...december, summary: { ...december.summary, spent_cents: 310_000, remaining_cents: -10_050 } }
    renderApp({ "GET /api/months/2026-12": over })

    expect(await screen.findByText(/já foi passado/)).toHaveTextContent("O limite do mês já foi passado em R$ 100,50.")
    expect(screen.getByLabelText("−R$ 100,50")).toHaveTextContent("−R$ 100,50")
    expect(screen.queryByText(/por dia/)).not.toBeInTheDocument()
  })

  it("restante zero já é limite passado; um centavo ainda dá por dia", async () => {
    const remaining = (cents: number) => ({ ...december, summary: { ...december.summary, remaining_cents: cents } })
    renderApp({ "GET /api/months/2026-12": remaining(0) })
    expect(await screen.findByText(/já foi passado/)).toHaveTextContent("O limite do mês já foi passado em R$ 0,00.")
    cleanup()

    renderApp({ "GET /api/months/2026-12": remaining(1) })
    expect(await screen.findByText(/por dia/)).toHaveTextContent("Dá R$ 0,00 por dia nos 29 dias que faltam.")
  })

  it("o ritmo só aparece com limite: some com zero e aparece com um centavo", async () => {
    const limit = (cents: number) => ({ ...december, summary: { ...december.summary, limit_cents: cents } })
    renderApp({ "GET /api/months/2026-12": limit(0) })
    await screen.findByText("hoje, 3/12")
    expect(screen.queryByText(/do mês corrido/)).not.toBeInTheDocument()
    cleanup()

    renderApp({ "GET /api/months/2026-12": limit(1) })
    expect(await screen.findByText(/do mês corrido/)).toBeInTheDocument()
  })

  it("conta do mês abre e fecha; na tela larga começa aberta", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    const toggle = screen.getByRole("button", { name: /^A conta do mês/ })
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!)
    const chevron = toggle.querySelector("svg")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(panel).toHaveAttribute("inert")
    expect(chevron).toHaveClass("-rotate-90")
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(panel).not.toHaveAttribute("inert")
    expect(chevron).not.toHaveClass("-rotate-90")
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    cleanup()

    setWide(true)
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)
    const wideToggle = screen.getByRole("button", { name: /^A conta do mês/ })
    expect(wideToggle).toHaveAttribute("aria-expanded", "true")
    await user.click(wideToggle)
    expect(wideToggle).toHaveAttribute("aria-expanded", "false")
  })

  it("entradas numa lista com tags Fixa e Variável e o + abre Nova entrada", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": { ...december, incomes: [december.incomes[1], december.incomes[0]] } })
    await screen.findByText(/Ainda dá pra gastar/)

    const rows = screen.getAllByRole("button", { name: /^Editar (Salário|13º salário)$/ })
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["Editar Salário", "Editar 13º salário"])
    expect(screen.getByRole("heading", { name: "Entradas" }).nextSibling).toHaveTextContent("R$ 12.300,00")

    const dialog = await newIncome(user)
    expect(within(dialog).getByRole("tab", { name: "Fixa" })).toHaveAttribute("aria-selected", "true")
    expect(within(dialog).getByRole("tab", { name: "Variável" })).toBeInTheDocument()
  })

  it("entrada sem data ou sem começo mostra só a tag e o que vai pro limite", async () => {
    const incomes = [
      { ...december.incomes[0], start_month: null },
      { ...december.incomes[1], date: null },
    ]
    renderApp({ "GET /api/months/2026-12": { ...december, incomes } })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(screen.getByRole("button", { name: "Editar Salário" })).toHaveTextContent(/^SalárioFixaR\$ 8\.200,00$/)
    expect(screen.getByRole("button", { name: "Editar 13º salário" })).toHaveTextContent(
      /^13º salárioVariável · R\$ 4\.100,00 pro limiteR\$ 4\.100,00$/,
    )
  })

  it("lança entrada variável com mês da tela e data de hoje", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "POST /api/incomes": () => [201, { id: 3, name: "PLR", amount_cents: 150_000, kind: "variable" }],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    const dialog = await newIncome(user, "Variável")
    await user.type(within(dialog).getByLabelText("Nome"), "PLR")
    await user.type(within(dialog).getByLabelText("Valor"), "1.500,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Entrada" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "PLR",
      amount_cents: 150_000,
      kind: "variable",
      month: "2026-12",
      date: "2026-12-03",
      released_cents: 0,
    })
  })

  it("lança entrada variável com o valor que vai pro limite", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "POST /api/incomes": () => [201, { id: 3 }],
      "PATCH /api/incomes/2": () => [200, december.incomes[1]],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    let dialog = await newIncome(user, "Variável")
    const released = within(dialog).getByLabelText("Vai pro limite")
    expect(released).toHaveValue("")
    expect(released).toHaveAttribute("placeholder", "0,00")
    await user.type(within(dialog).getByLabelText("Nome"), "13º")
    await user.type(within(dialog).getByLabelText("Valor"), "10.000,00")
    await user.type(released, "2.000,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Entrada" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toMatchObject({
      amount_cents: 1_000_000,
      released_cents: 200_000,
    })

    await user.click(screen.getByRole("button", { name: "Editar 13º salário" }))
    dialog = await screen.findByRole("dialog", { name: "Editar entrada" })
    expect(within(dialog).getByLabelText("Vai pro limite")).toHaveValue("4.100,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Alterações" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ released_cents: 410_000 })

    await user.click(screen.getByRole("button", { name: "Editar Salário" }))
    dialog = await screen.findByRole("dialog", { name: "Editar entrada" })
    expect(within(dialog).queryByLabelText("Vai pro limite")).not.toBeInTheDocument()
  })

  it("conta do mês mostra fixas, meta, variáveis liberadas e planejado", async () => {
    const released: Schemas["MonthView"] = {
      ...december,
      summary: {
        income_cents: 2_000_000, fixed_income_cents: 1_000_000, released_cents: 200_000,
        savings_goal_cents: 500_000, limit_cents: 700_000, spent_cents: 100_000, planned_cents: 500_000,
        remaining_cents: 600_000,
      },
      incomes: [
        { ...december.incomes[0], amount_cents: 1_000_000 },
        { ...december.incomes[1], amount_cents: 1_000_000, released_cents: 200_000 },
      ],
    }
    renderApp({ "GET /api/months/2026-12": released })
    await screen.findByText(/Ainda dá pra gastar/)

    const line = (label: string) => screen.getByText(label, { selector: "span" }).nextSibling
    expect(line("Entradas fixas")).toHaveTextContent("R$ 10.000,00")
    expect(line("− Meta de poupança")).toHaveTextContent("R$ 5.000,00")
    expect(line("+ Variáveis liberadas")).toHaveTextContent("R$ 2.000,00")
    expect(line("Limite")).toHaveTextContent("R$ 7.000,00")
    expect(line("Restante")).toHaveTextContent("R$ 6.000,00")
    expect(line("Planejado (fora do limite)")).toHaveTextContent("R$ 5.000,00")
    expect(screen.getByText("Planejado (fora do limite)").parentElement).toHaveClass("border-dashed")
    const ledger = screen.getByText("Limite", { selector: "span" }).closest("ul")
    expect(ledger?.textContent).toMatch(
      /^Entradas fixas.*− Meta de poupança.*\+ Variáveis liberadas.*Limite.*− Gasto no mês.*Restante.*Planejado \(fora do limite\)/,
    )
  })

  it("conta do mês sem entrada variável não mostra as liberadas", async () => {
    renderApp({ "GET /api/months/2026-12": { ...december, incomes: [december.incomes[0]] } })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(screen.getByText("Entradas fixas", { selector: "span" })).toBeInTheDocument()
    expect(screen.queryByText("+ Variáveis liberadas")).not.toBeInTheDocument()
    expect(screen.queryByText("Planejado (fora do limite)")).not.toBeInTheDocument()
  })

  it("meta de poupança calcula o limite com fixas e liberado", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/months/2026-12": {
        ...december,
        summary: { ...december.summary, income_cents: 2_000_000, fixed_income_cents: 1_000_000, released_cents: 200_000 },
      },
    })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(screen.getByText("Meta de poupança").nextSibling).toHaveTextContent("R$ 9.300,00")
    await user.click(screen.getByRole("button", { name: "Editar meta de poupança" }))
    const dialog = await screen.findByRole("dialog", { name: "Meta de poupança" })
    const input = within(dialog).getByLabelText("Guardar por mês")
    await user.clear(input)
    await user.type(input, "5.000,00")
    expect(within(dialog).getByText("Limite de gastos em Dezembro/26").nextSibling).toHaveTextContent(
      "R$ 7.000,00",
    )
  })

  it("edita a meta de poupança e recalcula o limite", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "PUT /api/goals/2026-12": () => [204],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Editar meta de poupança" }))
    const dialog = await screen.findByRole("dialog", { name: "Meta de poupança" })
    const input = within(dialog).getByLabelText("Guardar por mês")
    await user.clear(input)
    await user.type(input, "10.000,00")
    expect(within(dialog).getByText("Limite de gastos em Dezembro/26").nextSibling).toHaveTextContent(
      "R$ 2.300,00",
    )
    await user.click(within(dialog).getByRole("button", { name: "Salvar meta" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    const put = server.calls.find((c) => c.method === "PUT")
    expect(put?.path).toBe("/api/goals/2026-12")
    expect(put?.body).toEqual({ savings_goal_cents: 1_000_000 })
  })

  it("mostra toast quando a API responde 422", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/months/2026-12": december,
      "POST /api/incomes": () => [422, { message: "O valor não pode ser zero." }],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    const dialog = await newIncome(user)
    await user.type(within(dialog).getByLabelText("Nome"), "Freela")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Entrada" }))

    expect(await screen.findByText("Entrada não salva")).toBeInTheDocument()
    expect(screen.getByText("O valor não pode ser zero.")).toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: "Nova entrada" })).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Nome")).toHaveValue("Freela")
  })

  it("mês vazio mostra o hero apagado, o convite e o card de nenhuma entrada", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": emptyMonth("2026-12") })

    expect(await screen.findByText(/Sem entradas nem meta neste mês/)).toBeInTheDocument()
    expect(screen.getByLabelText("R$ 0,00")).toHaveClass("text-muted-foreground/50")
    expect(screen.getByLabelText("R$ 0,00").lastChild).not.toHaveClass("text-white/78")
    expect(screen.getByText(/Ainda dá pra gastar/)).not.toHaveClass("text-white/82")
    expect(screen.getByText(/Sem entradas nem meta neste mês/)).not.toHaveClass("text-white/82")
    expect(screen.queryByRole("button", { name: /^A conta do mês/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/dias que faltam/)).not.toBeInTheDocument()
    expect(screen.getByText("Nenhuma entrada")).toBeInTheDocument()
    expect(screen.getByText("Salário e o que mais cai no mês.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "+ Adicionar entrada" }))
    expect(await screen.findByRole("dialog", { name: "Nova entrada" })).toBeInTheDocument()
  })

  it("mês só com meta ou só com gasto não é vazio", async () => {
    const base = emptyMonth("2026-12")
    const goalOnly = { ...base, summary: { ...base.summary, savings_goal_cents: 100_000, limit_cents: -100_000, remaining_cents: -100_000 } }
    const expenseOnly = {
      ...base,
      expenses: [expense({ id: 40, kind: "one_off", name: "Pão", amount_cents: 1_000, month: "2026-12", date: "2026-12-01" })],
      summary: { ...base.summary, spent_cents: 1_000, remaining_cents: -1_000 },
    }
    for (const month of [goalOnly, expenseOnly]) {
      renderApp({ "GET /api/months/2026-12": month })
      expect(await screen.findByText("− Meta de poupança")).toBeInTheDocument()
      expect(screen.queryByText(/Sem entradas nem meta/)).not.toBeInTheDocument()
      cleanup()
    }
  })
})

const expense = (
  fields: Partial<Schemas["ExpenseInMonth"]> & Pick<Schemas["ExpenseInMonth"], "kind" | "name" | "amount_cents">,
): Schemas["ExpenseInMonth"] => ({ id: 1, payment: "credit", category_id: 17, planned: false, ...fields })

const notebook = expense({
  id: 30, kind: "installment", name: "Notebook", amount_cents: 45_000,
  start_month: "2026-10", installments: 12, installment: { number: 3, total: 12, prepaid: 0 },
})

const prepaidNotebook = expense({
  ...notebook,
  installment: { number: 3, total: 12, prepaid: 4 },
  prepayment: { id: 7, count: 4, discount_cents: 4_000, amount_cents: 176_000 },
})

const withExpenses: Schemas["MonthView"] = {
  ...december,
  expenses: [
    expense({ id: 10, kind: "recurring", name: "Academia", amount_cents: 12_990, category_id: 7, start_month: "2025-01" }),
    expense({ id: 11, kind: "installment", name: "Pneus", amount_cents: 31_250, category_id: 2, start_month: "2026-11", installments: 4, installment: { number: 2, total: 4, prepaid: 0 } }),
    expense({ id: 12, kind: "one_off", name: "Farmácia", amount_cents: 4_870, payment: "debit", month: "2026-12", date: "2026-12-02" }),
    expense({ id: 13, kind: "one_off", name: "Cashback", amount_cents: -1_530, month: "2026-12", date: "2026-12-01" }),
    expense({ id: 14, kind: "estimate", name: "Mercado", amount_cents: 40_000, category_id: 6, start_month: "2026-12" }),
  ],
}

/** Vai para a aba Gastos pela barra de baixo. */
async function openExpensesTab(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText(/Ainda dá pra gastar/)
  await user.click(within(screen.getByRole("navigation", { name: "Navegação" })).getByRole("tab", { name: "Gastos" }))
}

const group = (name: RegExp | string) => screen.getByRole("region", { name })
const GROUPS = /^(Recorrentes|Parcelamentos|Pontuais|Estimativas)$/

/** Os nomes dos gastos de um grupo, na ordem da tela. */
const names = (name: RegExp | string) =>
  within(group(name))
    .getAllByRole("button", { name: /^Editar / })
    .map((button) => button.getAttribute("aria-label")?.replace("Editar ", ""))

describe("Gastos", () => {
  it("mostra os quatro tipos de gasto em grupos, também ao trocar de mês", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/months/2026-12": withExpenses,
      "GET /api/months/2027-01": { ...withExpenses, month: "2027-01" },
    })
    await openExpensesTab(user)

    const kinds = ["Recorrentes", "Parcelamentos", "Pontuais", "Estimativas"]
    expect(screen.getAllByRole("region", { name: GROUPS }).map((region) => within(region).getByText(GROUPS).textContent)).toEqual(kinds)

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))

    expect(await screen.findByText("Janeiro/27")).toBeInTheDocument()
    for (const kind of kinds) expect(group(kind)).toBeInTheDocument()
  })

  it("resumo de topo com o gasto, o limite e a régua fina", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    expect(screen.getByText("de R$ 3.000,00")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "Régua do limite" })).toHaveClass("h-2")
    const toolbar = screen.getByRole("searchbox", { name: "Buscar gasto" }).parentElement?.parentElement
    expect(toolbar).not.toHaveClass("mt-0")
  })

  it("cada grupo lista os seus gastos com o detalhe e o total", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    expect(names(/Recorrentes/)).toEqual(["Academia"])
    expect(group(/Recorrentes/)).toHaveTextContent("1 gastoR$ 129,90")
    expect(within(group(/Recorrentes/)).getByText("desde Jan/25 · crédito · Sem categoria")).toBeInTheDocument()

    expect(within(group(/Parcelamentos/)).getByText("2 de 4 · crédito · Sem categoria")).toBeInTheDocument()
    expect(group(/Parcelamentos/)).toHaveTextContent("R$ 312,50")

    expect(names(/Pontuais/)).toEqual(["Farmácia", "Cashback"])
    expect(within(group(/Pontuais/)).getByText("02/12 · débito · Outros")).toBeInTheDocument()
    expect(within(group(/Pontuais/)).getByText("−R$ 15,30")).toHaveClass("text-positive")
    expect(within(group(/Pontuais/)).getByText("R$ 48,70")).not.toHaveClass("text-positive")
    expect(group(/Pontuais/)).toHaveTextContent("2 gastosR$ 33,40")

    const estimates = group(/Estimativas/)
    expect(estimates).toHaveClass("border-dashed")
    expect(group(/Recorrentes/)).not.toHaveClass("border-dashed")
    expect(within(estimates).getByText("Previsões que já contam no gasto do mês, até você encerrar.")).toBeInTheDocument()
    expect(within(estimates).getByRole("button", { name: "Editar Mercado" })).toHaveTextContent("🛒")
    expect(within(estimates).getByRole("button", { name: "Editar Mercado" })).toHaveTextContent("R$ 400,00previsto")
    expect(within(estimates).getByRole("button", { name: "Adicionar estimativa" })).toBeInTheDocument()
  })

  it("zero não fica verde", async () => {
    const user = userEvent.setup()
    const zero = expense({ id: 60, kind: "one_off", name: "Brinde", amount_cents: 0, month: "2026-12", date: "2026-12-01" })
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [...withExpenses.expenses, zero] } })
    await openExpensesTab(user)

    expect(within(screen.getByRole("button", { name: "Editar Brinde" })).getByText("R$ 0,00")).not.toHaveClass("text-positive")
  })

  it("agrupa por categoria com o percentual do gasto", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/categories": [...categories, { id: 7, emoji: "💪", name: "Academia" }, { id: 2, emoji: "🚗", name: "Carro" }],
      "GET /api/months/2026-12": withExpenses,
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("tab", { name: "Categoria" }))

    const regions = screen.getAllByRole("region", { name: /^(Mercado|Outros|Carro|Academia)$/ })
    expect(regions.map((region) => region.querySelector("[id]")?.textContent)).toEqual(["Mercado", "Carro", "Academia", "Outros"])
    // Gasto do mês sem planejado e sem estorno: 129,90 + 312,50 + 48,70 + 400,00 = 891,10
    expect(group("Mercado")).toHaveTextContent("1 gasto · 45% do gasto")
    expect(group("Outros")).toHaveTextContent("2 gastos · 4% do gasto")
    expect(within(group("Outros")).getByText("02/12 · débito · Pontual")).toBeInTheDocument()
    expect(within(group("Outros")).queryByRole("button", { name: /^Adicionar/ })).not.toBeInTheDocument()
    // barrinha da fatia, proporcional
    const bar = (name: string) => group(name).querySelector<HTMLElement>("i.bg-primary")
    expect(bar("Mercado")?.style.width).toBe(`${(40_000 / 89_110) * 100}%`)
    expect(bar("Outros")?.style.width).toBe(`${(3_340 / 89_110) * 100}%`)
  })

  it("por Tipo os grupos não têm a barrinha da fatia", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    expect(group(/^Recorrentes/).querySelector("i.bg-primary")).toBeNull()
  })

  it("por categoria: ordena pelo total, conta o centavo e categoria desconhecida vira Sem categoria", async () => {
    const user = userEvent.setup()
    const one = (id: number, category_id: number, amount_cents: number) =>
      expense({ id, kind: "one_off", name: `Gasto ${id}`, amount_cents, category_id, month: "2026-12", date: "2026-12-01" })
    renderApp({
      "GET /api/months/2026-12": {
        ...december,
        // Mercado tem o maior gasto sozinho, mas Outros soma mais; 99 não existe nas categorias
        expenses: [one(1, 6, 10_000), one(2, 17, 9_000), one(3, 17, 9_000), one(4, 99, 1), one(5, 99, 1)],
      },
    })
    await openExpensesTab(user)
    await user.click(screen.getByRole("tab", { name: "Categoria" }))

    const titles = screen.getAllByRole("region", { name: /^(Mercado|Outros|Sem categoria)$/ }).map(
      (region) => region.querySelector("[id]")?.textContent,
    )
    expect(titles).toEqual(["Outros", "Mercado", "Sem categoria"])
    expect(within(group("Sem categoria")).getByText("❔", { selector: "span[aria-hidden]" })).toBeInTheDocument()
  })

  it("por categoria: só centavos ou só estorno não dividem por zero", async () => {
    const user = userEvent.setup()
    const one = (id: number, category_id: number, amount_cents: number) =>
      expense({ id, kind: "one_off", name: `Gasto ${id}`, amount_cents, category_id, month: "2026-12", date: "2026-12-01" })
    renderApp({ "GET /api/months/2026-12": { ...december, expenses: [one(1, 6, 1), one(2, 17, 1)] } })
    await openExpensesTab(user)
    await user.click(screen.getByRole("tab", { name: "Categoria" }))
    expect(group("Mercado")).toHaveTextContent("1 gasto · 50% do gasto")
    cleanup()

    renderApp({ "GET /api/months/2026-12": { ...december, expenses: [one(3, 6, -1_530)] } })
    await openExpensesTab(user)
    expect(group("Mercado")).toHaveTextContent("1 gasto · 0% do gasto")
    // a barrinha tem um mínimo de 2% para aparecer
    expect(group("Mercado").querySelector<HTMLElement>("i.bg-primary")?.style.width).toBe("2%")
  })

  it("persiste o agrupar por", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)
    await user.click(screen.getByRole("tab", { name: "Categoria" }))
    cleanup()

    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)
    expect(screen.getByRole("tab", { name: "Categoria" })).toHaveAttribute("aria-selected", "true")
    expect(group("Mercado")).toBeInTheDocument()
  })

  it("preferência salva com lixo volta ao padrão: agrupa por Tipo, tudo aberto", async () => {
    const user = userEvent.setup()
    localStorage.setItem("bk-group", "{lixo")
    localStorage.setItem("bk-closed", "[lixo")
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    expect(screen.getByRole("tab", { name: "Tipo" })).toHaveAttribute("aria-selected", "true")
    expect(within(group(/^Recorrentes/)).getByRole("button", { name: /^Recorrentes/ })).toHaveAttribute("aria-expanded", "true")
  })

  it("recolhe e expande um grupo e Recolher tudo/Expandir tudo, lembrando os recolhidos", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    const toggle = (name: RegExp) => within(group(name)).getByRole("button", { name })
    await user.click(toggle(/^Recorrentes/))
    expect(toggle(/^Recorrentes/)).toHaveAttribute("aria-expanded", "false")
    expect(toggle(/^Recorrentes/).querySelector("svg")).toHaveClass("-rotate-90")
    expect(toggle(/^Parcelamentos/)).toHaveAttribute("aria-expanded", "true")
    expect(toggle(/^Parcelamentos/).querySelector("svg")).not.toHaveClass("-rotate-90")
    await user.click(toggle(/^Recorrentes/))
    expect(toggle(/^Recorrentes/)).toHaveAttribute("aria-expanded", "true")
    await user.click(toggle(/^Recorrentes/))

    await user.click(screen.getByRole("button", { name: "Recolher tudo" }))
    for (const name of [/^Recorrentes/, /^Parcelamentos/, /^Pontuais/, /^Estimativas/])
      expect(toggle(name)).toHaveAttribute("aria-expanded", "false")
    await user.click(screen.getByRole("button", { name: "Expandir tudo" }))
    expect(toggle(/^Pontuais/)).toHaveAttribute("aria-expanded", "true")
    await user.click(toggle(/^Pontuais/))
    cleanup()

    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)
    expect(toggle(/^Pontuais/)).toHaveAttribute("aria-expanded", "false")
    expect(toggle(/^Recorrentes/)).toHaveAttribute("aria-expanded", "true")
  })

  it("barra: o + redondo abre o novo gasto em Pontual", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Novo gasto" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getByRole("tab", { name: "Pontual" })).toHaveAttribute("aria-selected", "true")
  })

  it("cabeçalho ganha a borda de baixo só depois de rolar", async () => {
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)
    const header = screen.getByRole("banner")
    const scrollTo = (y: number) => {
      Object.defineProperty(window, "scrollY", { value: y, configurable: true })
      fireEvent.scroll(window)
    }
    onTestFinished(() => scrollTo(0))
    expect(header).toHaveClass("border-transparent")

    scrollTo(5)
    expect(header).toHaveClass("border-border")
    expect(header).not.toHaveClass("border-transparent")
    scrollTo(4)
    expect(header).toHaveClass("border-transparent")
  })

  it("barra de baixo: três abas com ícone e rótulo, e troca para Gastos", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    const nav = screen.getByRole("navigation", { name: "Navegação" })
    const tabs = within(nav).getAllByRole("tab")
    expect(tabs.map((tab) => [tab.textContent, tab.querySelector("svg") !== null])).toEqual([
      ["Balanço", true],
      ["Gastos", true],
      ["Análise", true],
    ])
    expect(within(screen.getByRole("banner")).queryAllByRole("tab")).toHaveLength(0)
    const indicator = within(nav).getByRole("tablist").firstElementChild as HTMLElement
    expect(indicator.style.transform).toBe("translateX(0%)")
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {})
    onTestFinished(() => scrollTo.mockRestore())

    await user.click(within(nav).getByRole("tab", { name: "Gastos" }))
    expect(group(/Recorrentes/)).toBeInTheDocument()
    expect(indicator.style.transform).toBe("translateX(100%)")
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
  })

  it("novo gasto vem em Pontual, com Crédito e ❔", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 20 }],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "+ Novo gasto" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Pontual", "Recorrente", "Parcelamento", "Estimativa", "Crédito", "Débito",
    ])
    expect(within(dialog).getByRole("tab", { name: "Pontual" })).toHaveAttribute("aria-selected", "true")
    expect(within(dialog).getByText("Entra em Dezembro/26.")).toBeInTheDocument()
    expect(within(dialog).getByRole("tab", { name: "Crédito" })).toHaveAttribute("aria-selected", "true")
    expect(within(dialog).getByLabelText("Categoria")).toHaveTextContent("❔ Outros")
    expect(within(dialog).getByLabelText("Nome")).toHaveAttribute("placeholder", "Ex.: Mercado Giassi…")
    // Categoria e Data lado a lado; o Mês sozinho na linha.
    const row = (label: string) => within(dialog).getByText(label, { selector: "label" }).parentElement?.parentElement
    expect(row("Categoria")).toHaveClass("grid-cols-2")
    expect(row("Mês")).not.toHaveClass("grid-cols-2")
    await user.type(within(dialog).getByLabelText("Nome"), "Padaria")
    await user.type(within(dialog).getByLabelText("Valor"), "12,50")
    await user.click(within(dialog).getByRole("tab", { name: "Débito" }))
    await user.click(within(dialog).getByRole("button", { name: "Salvar Gasto" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Padaria",
      amount_cents: 1_250,
      kind: "one_off",
      payment: "debit",
      category_id: 17,
      month: "2026-12",
      date: "2026-12-03",
      planned: false,
    })
  })
})

const iphone = expense({
  id: 15, kind: "one_off", name: "iPhone", amount_cents: 500_000, payment: "debit", category_id: 9,
  month: "2026-12", date: "2026-12-04", planned: true,
})

const withPlanned: Schemas["MonthView"] = {
  ...withExpenses,
  summary: { ...withExpenses.summary, planned_cents: 500_000 },
  expenses: [...withExpenses.expenses, iphone],
}

describe("Gasto planejado", () => {
  it("vai pro bloco Planejado com subtotal, o resumo mostra o planejado e a régua ignora", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withPlanned })
    await screen.findByText(/Ainda dá pra gastar/)
    expect(screen.getByText("Pontual", { selector: "li" })).toHaveTextContent("PontualR$ 33,40")

    await openExpensesTab(user)
    expect(screen.getByText("de R$ 3.000,00 · + R$ 5.000,00 planejado")).toBeInTheDocument()
    const ruler = screen.getByRole("img", { name: "Régua do limite" })
    expect(ruler.querySelector("[data-kind=one_off]")).toHaveStyle({ width: `${(3_340 / 300_000) * 100}%` })

    const pontual = group(/Pontuais/)
    expect(pontual).toHaveTextContent("3 gastosR$ 5.033,40")
    expect(names(/Pontuais/)).toEqual(["Farmácia", "Cashback", "iPhone"])
    expect(within(pontual).getByText("No limite").nextSibling).toHaveTextContent("R$ 33,40")
    const plannedHead = within(pontual).getByText("Planejado (fora do limite)")
    expect(plannedHead.nextSibling).toHaveTextContent("R$ 5.000,00")
    expect(plannedHead.parentElement).toHaveClass("border-dashed", "uppercase")
    expect(plannedHead.parentElement?.nextSibling).toHaveTextContent("iPhone")
    expect(plannedHead.parentElement?.nextSibling).not.toHaveTextContent("Farmácia")
  })

  it("grupo sem planejado fica como antes", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withPlanned })
    await openExpensesTab(user)

    expect(within(group(/Recorrentes/)).queryByText("No limite")).not.toBeInTheDocument()
    expect(within(group(/Recorrentes/)).queryByText(/Planejado/)).not.toBeInTheDocument()
  })

  it("mês sem planejado não mostra o planejado no resumo", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    expect(screen.queryByText(/planejado/)).not.toBeInTheDocument()
  })

  it("marca gasto novo como planejado pela caixinha", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 20 }],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "+ Novo gasto" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    const planned = within(dialog).getByRole("checkbox", { name: "Gasto planejado (fora do limite)" })
    expect(planned).not.toBeChecked()
    await user.type(within(dialog).getByLabelText("Nome"), "iPhone")
    await user.type(within(dialog).getByLabelText("Valor"), "5.000,00")
    await user.click(planned)
    await user.click(within(dialog).getByRole("button", { name: "Salvar Gasto" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "iPhone", planned: true })
  })

  it("edita gasto planejado mantém a caixinha marcada", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withPlanned,
      "PATCH /api/expenses/15": () => [200, iphone],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar iPhone" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar gasto" })
    expect(within(dialog).getByRole("checkbox", { name: "Gasto planejado (fora do limite)" })).toBeChecked()
    await user.click(within(dialog).getByRole("button", { name: "Salvar Alterações" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ planned: true })
  })

  it("entrada não tem a caixinha de planejado nem o pagamento", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Adicionar entrada" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument()
    expect(within(dialog).queryByRole("tab", { name: "Crédito" })).not.toBeInTheDocument()
  })
})

describe("Edição e erros", () => {
  it("abre o mês corrente quando a URL não tem ?m=", async () => {
    window.history.replaceState(null, "", "/")
    const server = renderApp({ "GET /api/months/2026-12": december })

    expect(screen.getByText("Dezembro/26")).toBeInTheDocument()
    await screen.findByText(/Ainda dá pra gastar/)
    expect(server.calls.some((c) => c.path === "/api/months/2026-12")).toBe(true)
  })

  it("?m= inválido abre o mês corrente", async () => {
    window.history.replaceState(null, "", "/?m=2026-13")
    renderApp({ "GET /api/months/2026-12": december })

    expect(screen.getByText("Dezembro/26")).toBeInTheDocument()
    await screen.findByText(/Ainda dá pra gastar/)
  })

  it("navega para o mês anterior e o próximo", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "GET /api/months/2026-11": emptyMonth("2026-11"),
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Mês anterior" }))
    expect(screen.getByText("Novembro/26")).toBeInTheDocument()
    expect(window.location.search).toBe("?m=2026-11")
    expect(await screen.findByText("Nenhuma entrada")).toBeInTheDocument()
    expect(server.calls.some((c) => c.path === "/api/months/2026-11")).toBe(true)

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))
    expect(screen.getByText("Dezembro/26")).toBeInTheDocument()
    expect(window.location.search).toBe("?m=2026-12")
  })

  it("mostra toast quando o mês não carrega", async () => {
    renderApp({ "GET /api/months/2026-12": () => [500, { message: "Erro interno." }] })

    expect(await screen.findByText("Não foi possível carregar Dezembro/26")).toBeInTheDocument()
    expect(screen.getByLabelText("Carregando")).toBeInTheDocument()
  })

  it("mostra o toast de conexão quando a API responde 500", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/months/2026-12": december,
      "POST /api/incomes": () => [500, { message: "Erro interno." }],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Adicionar entrada" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.type(within(dialog).getByLabelText("Nome"), "Freela")
    await user.type(within(dialog).getByLabelText("Valor"), "100")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Entrada" }))

    expect(
      await screen.findByText("Entrada não salva. Confira a conexão e tente de novo."),
    ).toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: "Nova entrada" })).toBeInTheDocument()
  })

  it("aceita ponto como separador decimal no valor", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "POST /api/incomes": () => [201, { id: 3 }],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Adicionar entrada" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.type(within(dialog).getByLabelText("Nome"), "Freela")
    await user.type(within(dialog).getByLabelText("Valor"), "12.50")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Entrada" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Freela",
      amount_cents: 1_250,
      kind: "fixed",
      start_month: "2026-12",
    })
  })

  it("edita a entrada fixa a partir do mês da tela", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "PATCH /api/incomes/1": () => [200, december.incomes[0]],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Editar Salário" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar entrada" })
    expect(dialog).toHaveTextContent("As mudanças valem de Dezembro/26 em diante.")
    expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument()
    const value = within(dialog).getByLabelText("Valor")
    expect(value).toHaveValue("8.200,00")
    await user.clear(value)
    await user.type(value, "8.500,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Alterações" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    const patch = server.calls.find((c) => c.method === "PATCH")
    expect(patch?.search).toBe("?month=2026-12")
    expect(patch?.body).toEqual({ name: "Salário", amount_cents: 850_000 })
  })

  it("apaga a entrada variável", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "DELETE /api/incomes/2": () => [204],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Editar 13º salário" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar entrada" })
    expect(dialog).toHaveTextContent("Entra em Dezembro/26.")
    await user.click(within(dialog).getByRole("button", { name: "Apagar" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    const del = server.calls.find((c) => c.method === "DELETE")
    expect(del?.path).toBe("/api/incomes/2")
    expect(del?.search).toBe("?month=2026-12")
  })

  it("edita um recorrente sem mandar o mês de início e encerra a série", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "PATCH /api/expenses/10": () => [200, withExpenses.expenses[0]],
      "DELETE /api/expenses/10": () => [204],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar Academia" }))
    let dialog = await screen.findByRole("dialog", { name: "Editar recorrente" })
    expect(dialog).toHaveTextContent("As mudanças valem de Dezembro/26 em diante.")
    expect(within(dialog).getByRole("tab", { name: "Crédito" })).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Categoria")).toBeInTheDocument()
    expect(within(dialog).queryByLabelText("Começa em")).not.toBeInTheDocument()
    expect(within(dialog).queryByRole("tab", { name: "Recorrente" })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Salvar Alterações" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    const patch = server.calls.find((c) => c.method === "PATCH")
    expect(patch?.search).toBe("?month=2026-12")
    expect(patch?.body).toEqual({
      name: "Academia", amount_cents: 12_990, payment: "credit", category_id: 7, planned: false,
    })

    await user.click(screen.getByRole("button", { name: "Editar Academia" }))
    dialog = await screen.findByRole("dialog", { name: "Editar recorrente" })
    await user.click(within(dialog).getByRole("button", { name: "Encerrar a partir de Dez/26" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    const del = server.calls.find((c) => c.method === "DELETE")
    expect(del?.path).toBe("/api/expenses/10")
    expect(del?.search).toBe("?month=2026-12")
  })

  it("o + do grupo Recorrentes abre o novo gasto em Recorrente, com o Começa em", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    await user.click(within(group(/Recorrentes/)).getByRole("button", { name: "Adicionar recorrente" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getByRole("tab", { name: "Recorrente" })).toHaveAttribute("aria-selected", "true")
    expect(within(dialog).getByLabelText("Começa em")).toHaveTextContent("Dez/26")
  })

  it("o + do grupo Parcelamentos abre o novo gasto em Parcelamento, com a parcela do mês e a última", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 21 }],
    })
    await openExpensesTab(user)

    await user.click(within(group(/Parcelamentos/)).getByRole("button", { name: "Adicionar parcelamento" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getByRole("tab", { name: "Parcelamento" })).toHaveAttribute("aria-selected", "true")
    await user.type(within(dialog).getByLabelText("Nome"), "Cadeira")
    await user.type(within(dialog).getByLabelText("Valor da parcela"), "200")
    expect(dialog).not.toHaveTextContent("A última parcela")
    await user.type(within(dialog).getByLabelText("Nº de parcelas"), "3")
    expect(dialog).toHaveTextContent(
      "Em Dezembro/26 aparece como 1 de 3. A última parcela cai em Fevereiro/27.",
    )
    await user.click(within(dialog).getByRole("button", { name: "Salvar Gasto" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Cadeira",
      amount_cents: 20_000,
      kind: "installment",
      payment: "credit",
      category_id: 17,
      start_month: "2026-12",
      installments: 3,
      planned: false,
    })
  })

  it("edita o parcelamento inteiro e apaga a compra", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "PATCH /api/expenses/11": () => [200, withExpenses.expenses[1]],
      "DELETE /api/expenses/11": () => [204],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar Pneus" }))
    let dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(dialog).toHaveTextContent("As mudanças valem para todas as parcelas.")
    expect(dialog).toHaveTextContent(
      "Em Dezembro/26 aparece como 2 de 4. A última parcela cai em Fevereiro/27.",
    )
    await user.click(within(dialog).getByRole("button", { name: "Salvar Alterações" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toEqual({
      name: "Pneus",
      amount_cents: 31_250,
      payment: "credit",
      category_id: 2,
      start_month: "2026-11",
      installments: 4,
      planned: false,
    })

    await user.click(screen.getByRole("button", { name: "Editar Pneus" }))
    dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    await user.click(within(dialog).getByRole("button", { name: "Apagar compra" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "DELETE")?.path).toBe("/api/expenses/11")
  })

  it("antecipa parcelas pelo diálogo e mostra na linha", async () => {
    const user = userEvent.setup()
    let posts = 0
    const server = renderApp({
      "GET /api/months/2026-12": () => [
        200,
        { ...withExpenses, expenses: [...withExpenses.expenses, posts > 1 ? prepaidNotebook : notebook] },
      ],
      "POST /api/expenses/30/prepayments": () =>
        ++posts === 1
          ? [422, { message: "Não sobram parcelas suficientes para antecipar." }]
          : [201, { id: 7, expense_id: 30, month: "2026-12", count: 4, discount_cents: 4_000 }],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar Notebook" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(dialog).toHaveTextContent("Antecipar parcelas em Dezembro/26")
    expect(dialog).not.toHaveTextContent("Você paga")
    await user.type(within(dialog).getByLabelText("Quantas"), "4")
    await user.type(within(dialog).getByLabelText("Desconto"), "40,00")
    expect(dialog).toHaveTextContent(
      "Você paga R$ 1.760,00 em vez de R$ 1.800,00. A última parcela passa para Maio/27. Dá para antecipar até 9.",
    )

    await user.click(within(dialog).getByRole("button", { name: "Antecipar" }))
    expect(await screen.findByText("Antecipação não salva")).toBeInTheDocument()
    expect(screen.getByText("Não sobram parcelas suficientes para antecipar.")).toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: "Editar parcelamento" })).toBeInTheDocument()

    await user.type(within(dialog).getByLabelText("Desconto"), "{Enter}")
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.some((c) => c.method === "PATCH")).toBe(false)
    expect(server.calls.filter((c) => c.method === "POST").at(-1)?.body).toEqual({
      month: "2026-12",
      count: 4,
      discount_cents: 4_000,
    })

    const row = await screen.findByRole("button", { name: "Editar Notebook" })
    await waitFor(() => expect(row).toHaveTextContent("R$ 2.210,00R$ 450,00 + antecipação"))
    expect(within(row).getByText("3 de 12 · +4 antecipadas · crédito · Outros")).toBeInTheDocument()
    expect(group(/Parcelamentos/)).toHaveTextContent("2 gastosR$ 2.522,50")
  })

  it("uma parcela antecipada fica no singular", async () => {
    const user = userEvent.setup()
    const one = {
      ...prepaidNotebook,
      installment: { number: 3, total: 12, prepaid: 1 },
      prepayment: { id: 7, count: 1, discount_cents: 0, amount_cents: 45_000 },
    }
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [one] } })
    await openExpensesTab(user)

    const row = screen.getByRole("button", { name: "Editar Notebook" })
    expect(within(row).getByText("3 de 12 · +1 antecipada · crédito · Outros")).toBeInTheDocument()
  })

  it("desfaz a antecipação do mês", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": { ...withExpenses, expenses: [prepaidNotebook] },
      "DELETE /api/prepayments/7": () => [204],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar Notebook" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(dialog).toHaveTextContent("A última parcela cai em Maio/27.")
    expect(dialog).toHaveTextContent("Antecipação em Dezembro/26")
    expect(dialog).toHaveTextContent("4 parcelas com R$ 40,00 de desconto: R$ 1.760,00.")
    expect(within(dialog).queryByLabelText("Quantas")).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Desfazer antecipação" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "DELETE")?.path).toBe("/api/prepayments/7")
  })

  it("antecipar desconta as já antecipadas e só aceita quantidade a partir de 1", async () => {
    const user = userEvent.setup()
    const almostDone = expense({
      ...notebook,
      start_month: "2026-05",
      installment: { number: 8, total: 12, prepaid: 3 },
    })
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [almostDone] } })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar Notebook" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(dialog).toHaveTextContent("Antecipar parcelas em Dezembro/26")
    const quantity = within(dialog).getByLabelText("Quantas")
    await user.type(quantity, "0")
    expect(dialog).not.toHaveTextContent("Você paga")
    await user.clear(quantity)
    await user.type(quantity, "1")
    expect(dialog).toHaveTextContent(
      "Você paga R$ 450,00 em vez de R$ 450,00. A última parcela passa para Dezembro/26. Dá para antecipar até 1.",
    )
  })

  it("parcelamento antigo mostra a parcela do mês e não oferece antecipar", async () => {
    const user = userEvent.setup()
    const old = expense({
      id: 30, kind: "installment", name: "Notebook", amount_cents: 50_000,
      start_month: "2025-01", installments: 24, installment: { number: 24, total: 24, prepaid: 0 },
    })
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [old] } })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar Notebook" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(dialog).toHaveTextContent(
      "Em Dezembro/26 aparece como 24 de 24. A última parcela cai em Dezembro/26.",
    )
    expect(dialog).not.toHaveTextContent("Antecipar parcelas")
    expect(within(dialog).getByLabelText("1ª parcela em")).toHaveTextContent("Jan/25")
    await user.clear(within(dialog).getByLabelText("Nº de parcelas"))
    await user.type(within(dialog).getByLabelText("Nº de parcelas"), "12")
    expect(dialog).toHaveTextContent("Não aparece em Dezembro/26. A última parcela cai em Dezembro/25.")
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("edita e apaga um gasto pontual", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "PATCH /api/expenses/12": () => [200, withExpenses.expenses[2]],
      "DELETE /api/expenses/12": () => [204],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Editar Farmácia" }))
    let dialog = await screen.findByRole("dialog", { name: "Editar gasto" })
    expect(dialog).toHaveTextContent("Entra em Dezembro/26.")
    expect(within(dialog).getByRole("tab", { name: "Débito" })).toHaveAttribute("aria-selected", "true")
    await user.click(within(dialog).getByRole("button", { name: "Salvar Alterações" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toEqual({
      name: "Farmácia",
      amount_cents: 4_870,
      payment: "debit",
      category_id: 17,
      month: "2026-12",
      date: "2026-12-02",
      planned: false,
    })

    await user.click(screen.getByRole("button", { name: "Editar Farmácia" }))
    await screen.findByRole("dialog", { name: "Editar gasto" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    await user.click(screen.getByRole("button", { name: "Editar Farmácia" }))
    dialog = await screen.findByRole("dialog", { name: "Editar gasto" })
    await user.click(within(dialog).getByRole("button", { name: "Apagar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "DELETE")?.path).toBe("/api/expenses/12")
  })
})

describe("Diálogos", () => {
  const pickOption = async (user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, name: string) => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    await user.click(trigger)
    await user.click(await screen.findByRole("option", { name }))
  }

  it("troca o tipo da entrada nova e mostra os campos do tipo", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Adicionar entrada" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    expect(within(dialog).getByLabelText("Começa em")).toHaveTextContent("Dez/26")
    expect(within(dialog).queryByLabelText("Data")).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole("tab", { name: "Variável" }))
    expect(within(dialog).getByLabelText("Data")).toHaveValue("2026-12-03")
    expect(within(dialog).getByLabelText("Mês")).toHaveTextContent("Dez/26")
    expect(within(dialog).queryByLabelText("Começa em")).not.toBeInTheDocument()
  })

  it("fecha a meta de poupança com Esc sem salvar; nenhum diálogo tem o X", async () => {
    const user = userEvent.setup()
    const server = renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Editar meta de poupança" }))
    const dialog = await screen.findByRole("dialog", { name: "Meta de poupança" })
    expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument()
    await user.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.some((c) => c.method === "PUT")).toBe(false)
  })

  it("manda valor negativo (cashback) e 0 quando o valor não é número", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 22 }],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    for (const typed of ["-15,30", "abc"]) {
      await user.click(screen.getByRole("button", { name: "Novo gasto" }))
      const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
      await user.type(within(dialog).getByLabelText("Nome"), "Cashback")
      await user.type(within(dialog).getByLabelText("Valor"), typed)
      await user.click(within(dialog).getByRole("button", { name: "Salvar Gasto" }))
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    }

    const posts = server.calls.filter((c) => c.method === "POST")
    expect(posts.map((c) => (c.body as { amount_cents: number }).amount_cents)).toEqual([-1_530, 0])
  })

  it("o mês do lançamento oferece 12 meses para trás e 12 para frente", async () => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Adicionar entrada" }))
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.click(within(dialog).getByLabelText("Começa em"))
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent)

    expect(options).toHaveLength(25)
    expect(options[0]).toBe("Dez/25")
    expect(options[24]).toBe("Dez/27")
  })

  it("parcelamento: 1x, começo no mês seguinte e N vazio", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [422, { message: "O número de parcelas deve ser pelo menos 1." }],
    })
    await openExpensesTab(user)

    await user.click(screen.getByRole("button", { name: "Adicionar parcelamento" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    await user.type(within(dialog).getByLabelText("Nome"), "Fone")
    await user.type(within(dialog).getByLabelText("Valor da parcela"), "90")
    await user.type(within(dialog).getByLabelText("Nº de parcelas"), "1")
    expect(dialog).toHaveTextContent("Em Dezembro/26 aparece como 1 de 1. A última parcela cai em Dezembro/26.")

    await pickOption(user, within(dialog).getByLabelText("1ª parcela em"), "Jan/27")
    expect(dialog).toHaveTextContent("Não aparece em Dezembro/26. A última parcela cai em Janeiro/27.")

    await user.clear(within(dialog).getByLabelText("Nº de parcelas"))
    await user.click(within(dialog).getByRole("button", { name: "Salvar Gasto" }))
    expect(await screen.findByText("O número de parcelas deve ser pelo menos 1.")).toBeInTheDocument()
    expect(server.calls.find((c) => c.method === "POST")?.body).toMatchObject({
      start_month: "2027-01",
      installments: 0,
    })
  })

  it("gasto pontual novo diz o mês escolhido no seletor", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Novo gasto" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    await pickOption(user, within(dialog).getByLabelText("Mês"), "Jan/27")
    expect(within(dialog).getByText("Entra em Janeiro/27.")).toBeInTheDocument()
  })
})

describe("Contrato visual do mockup", () => {
  it("mostra o total de cada tipo na legenda, zerado quando não há gasto", async () => {
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    for (const label of ["Recorrente", "Parcelas", "Pontual", "Estimativas"]) {
      expect(screen.getByText(label, { selector: "li" })).toHaveTextContent(`${label}R$ 0,00`)
    }
  })

  it("trilha de parcelas pinta as pagas e marca as antecipadas", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [withExpenses.expenses[1], prepaidNotebook] } })
    await openExpensesTab(user)

    const squares = (name: string) => {
      const track = screen.getByRole("button", { name: `Editar ${name}` }).querySelector("[aria-hidden] > i")?.parentElement
      return Array.from(track?.querySelectorAll("i") ?? []).map((square) =>
        square.classList.contains("bg-par") ? "paga" : square.classList.contains("bg-track") ? "falta" : "antecipada",
      )
    }
    expect(squares("Pneus")).toEqual(["paga", "paga", "falta", "falta"])
    expect(squares("Notebook")).toEqual([...Array(3).fill("paga"), ...Array(5).fill("falta"), ...Array(4).fill("antecipada")])
  })

  it("régua: cada tipo na proporção do limite, sem fatia para tipo zerado", async () => {
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    const ruler = screen.getAllByRole("img", { name: "Régua do limite" })[0]
    const widths = Array.from(ruler.querySelectorAll("span")).map((slice) => [slice.dataset.kind, slice.style.width])
    expect(widths).toEqual([
      ["recurring", `${(12_990 / 300_000) * 100}%`],
      ["installment", `${(31_250 / 300_000) * 100}%`],
      ["one_off", `${(3_340 / 300_000) * 100}%`],
      ["estimate", `${(40_000 / 300_000) * 100}%`],
    ])
    cleanup()

    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)
    expect(screen.getAllByRole("img", { name: "Régua do limite" })[0].querySelectorAll("span")).toHaveLength(0)
  })

  it("régua: gasto acima do limite divide pelo gasto, ignorando tipo só com cashback", async () => {
    const base = emptyMonth("2026-12")
    const over = {
      ...base,
      expenses: [
        expense({ id: 50, kind: "recurring", name: "Aluguel", amount_cents: 6_000, start_month: "2026-12" }),
        expense({ id: 51, kind: "installment", name: "Bala", amount_cents: 1, start_month: "2026-12", installments: 1, installment: { number: 1, total: 1, prepaid: 0 } }),
        expense({ id: 52, kind: "one_off", name: "Cashback", amount_cents: -500, month: "2026-12", date: "2026-12-01" }),
        expense({ id: 53, kind: "estimate", name: "Mercado", amount_cents: 6_000, start_month: "2026-12" }),
      ],
      summary: { ...base.summary, income_cents: 10_000, limit_cents: 10_000, spent_cents: 11_501, remaining_cents: -1_501 },
    }
    renderApp({ "GET /api/months/2026-12": over })
    await screen.findByText(/Ainda dá pra gastar/)

    const ruler = screen.getAllByRole("img", { name: "Régua do limite" })[0]
    const widths = Array.from(ruler.querySelectorAll("span")).map((slice) => [slice.dataset.kind, slice.style.width])
    expect(widths).toEqual([
      ["recurring", `${(6_000 / 12_001) * 100}%`],
      ["installment", `${(1 / 12_001) * 100}%`],
      ["estimate", `${(6_000 / 12_001) * 100}%`],
    ])
  })

  it("bolinha hachurada com contorno só na estimativa", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)

    expect(group(/Estimativas/).querySelector("i")).toHaveClass("outline-est")
    expect(group(/Recorrentes/).querySelector("i")).not.toHaveClass("outline-est")
  })
})

describe("Tema", () => {
  it("o switch alterna o modo escuro e salva a escolha", async () => {
    const user = userEvent.setup()
    const color = document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }))
    onTestFinished(() => color.remove())
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    const theme = screen.getByRole("switch", { name: "Modo escuro" })
    expect(theme).toHaveAttribute("aria-checked", "false")
    expect(color).toHaveAttribute("content", "#FAF7FC")
    const thumb = theme.firstElementChild
    expect(thumb).not.toHaveClass("translate-x-[30px]")
    await user.click(theme)
    expect(theme).toHaveAttribute("aria-checked", "true")
    expect(thumb).toHaveClass("translate-x-[30px]")
    expect(document.documentElement).toHaveClass("dark")
    expect(localStorage.getItem("bk-theme")).toBe("dark")
    expect(color).toHaveAttribute("content", "#141017")

    await user.click(theme)
    expect(theme).toHaveAttribute("aria-checked", "false")
    expect(document.documentElement).not.toHaveClass("dark")
    expect(localStorage.getItem("bk-theme")).toBe("light")
    expect(color).toHaveAttribute("content", "#FAF7FC")
  })
})

describe("Análise", () => {
  const trend = (
    month: string,
    summary: Partial<Schemas["MonthSummary"]>,
    categories: [number, number][],
  ): Schemas["MonthTrend"] => ({
    month,
    summary: { ...emptyMonth(month).summary, ...summary },
    kinds: { recurring: 0, installment: 0, one_off: 0, estimate: 0 },
    categories: categories.map(([category_id, cents]) => ({ category_id, cents })),
  })
  const series = [
    trend("2026-11", { income_cents: 820_000, spent_cents: 390_000, savings_goal_cents: 400_000 }, [[6, 350_000], [17, 40_000]]),
    trend(
      "2026-12",
      { income_cents: 1_230_000, spent_cents: 300_000, planned_cents: 100_000, savings_goal_cents: 930_000 },
      [[6, 300_000], [17, 100_000]],
    ),
  ]
  const byMonth: Record<string, Schemas["MonthTrend"][]> = {
    "2026-11": [series[0]],
    "2026-08": [trend("2026-08", { spent_cents: 100_000 }, [[6, 100_000]])],
  }
  const trends = (_: unknown, search: string): Reply => {
    const query = new URLSearchParams(search)
    return [200, query.get("months") === "1" ? byMonth[query.get("to")!] ?? [] : series]
  }
  const openAnalysis = async (routes: Record<string, Route> = {}) => {
    const user = userEvent.setup()
    const server = renderApp({ "GET /api/months/2026-12": december, "GET /api/trends": trends, ...routes })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Análise" })[0])
    return { user, server }
  }
  const card = async (title: string) =>
    (await screen.findByRole("heading", { name: title })).closest("[data-slot=card]") as HTMLElement

  it("mostra as categorias do mês com valor e percentual", async () => {
    await openAnalysis()

    const where = await card("Onde foi o dinheiro")
    expect(where).toHaveTextContent("Dezembro/26 · R$ 4.000,00 com o planejado")
    const rows = within(where).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("🛒 Mercado")
    expect(rows[0]).toHaveTextContent("R$ 3.000,00 · 75%")
    expect(rows[1]).toHaveTextContent("❔ Outros")
    expect(rows[1]).toHaveTextContent("R$ 1.000,00 · 25%")
  })

  it("rosca: total no centro; a fatia sob o mouse mostra a categoria e esmaece as outras", async () => {
    // O jsdom não mede elementos: sem tamanho, o Recharts não desenha a rosca.
    const sizes = (["clientWidth", "clientHeight"] as const).map((side) =>
      vi.spyOn(HTMLElement.prototype, side, "get").mockReturnValue(176),
    )
    onTestFinished(() => sizes.forEach((size) => size.mockRestore()))
    const { user } = await openAnalysis()

    const where = await card("Onde foi o dinheiro")
    await waitFor(() => expect(where.querySelectorAll(".recharts-pie-sector path")).toHaveLength(2))
    const sectors = () => Array.from(where.querySelectorAll(".recharts-pie-sector path"))
    expect(where).toHaveTextContent("R$ 4.000,00no mês")
    expect(sectors().map((path) => path.getAttribute("opacity"))).toEqual(["1", "1"])
    // começa no topo (88,4) e gira no sentido horário: os 75% do Mercado vão até as 9 horas (4,88)
    expect(sectors()[0].getAttribute("d")?.replace(/\s/g, "")).toMatch(/^M88,4A84,84,0,1,1,4,88L/)

    await user.hover(sectors()[1])
    expect(where).toHaveTextContent("R$ 1.000,00❔ Outros · 25%")
    expect(sectors().map((path) => path.getAttribute("opacity"))).toEqual(["0.35", "1"])

    fireEvent.mouseOut(sectors()[1], { relatedTarget: document.body })
    expect(where).toHaveTextContent("R$ 4.000,00no mês")
    expect(sectors().map((path) => path.getAttribute("opacity"))).toEqual(["1", "1"])
  })

  it("compara com o mês anterior com a variação", async () => {
    await openAnalysis()

    const compare = await card("Comparado a")
    expect(within(compare).getByRole("combobox")).toHaveTextContent("Novembro/26")
    await waitFor(() => expect(within(compare).getAllByRole("listitem")).toHaveLength(3))
    const rows = within(compare).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("❔ Outros")
    expect(rows[0]).toHaveTextContent("R$ 400,00 → R$ 1.000,00")
    expect(within(rows[0]).getByText("▲ +R$ 600,00")).toHaveClass("text-destructive")
    expect(rows[1]).toHaveTextContent("🛒 Mercado")
    expect(rows[1]).toHaveTextContent("R$ 3.500,00 → R$ 3.000,00")
    expect(within(rows[1]).getByText("▼ −R$ 500,00")).toHaveClass("text-positive")
    expect(rows[2]).toHaveTextContent("Total")
    expect(rows[2]).toHaveTextContent("R$ 3.900,00 → R$ 4.000,00")
    expect(rows[2]).toHaveTextContent("▲ +R$ 100,00")
  })

  it("mostra o poupado do mês e a meta", async () => {
    await openAnalysis()

    const savings = await card("Poupança")
    expect(savings).toHaveTextContent("Poupado em dezembro: R$ 8.300,00 (meta R$ 9.300,00)")
    expect(savings).toHaveTextContent("Entradas − gasto − planejado. Verde quando bateu a meta.")
    expect(await card("Gasto mês a mês")).toHaveTextContent("2 meses até Dezembro/26")
  })

  it("volta a comparar com o mês anterior quando o mês do header muda", async () => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    const { user } = await openAnalysis({ "GET /api/months/2027-01": { ...december, month: "2027-01" } })
    const compare = await card("Comparado a")
    await user.click(within(compare).getByRole("combobox"))
    await user.click(screen.getByRole("option", { name: "Agosto/26" }))
    await waitFor(() => expect(within(compare).getByRole("combobox")).toHaveTextContent("Agosto/26"))

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))

    expect(await screen.findByText("Janeiro/27")).toBeInTheDocument()
    await waitFor(async () => expect(within(await card("Comparado a")).getByRole("combobox")).toHaveTextContent("Dezembro/26"))
  })

  it("categoria desconhecida aparece com ❔", async () => {
    const unknown = trend("2026-12", {}, [[999, 100_000]])
    await openAnalysis({ "GET /api/trends": [unknown] })

    expect(within(await card("Onde foi o dinheiro")).getAllByRole("listitem")[0]).toHaveTextContent(/^❔R\$ 1\.000,00/)
  })

  it("a bolinha da legenda tem a cor da fatia e estorno fica cinza", async () => {
    const refund = trend("2026-12", {}, [[6, 300_000], [17, 100_000], [999, -6_000]])
    await openAnalysis({ "GET /api/trends": [refund] })

    const dots = within(await card("Onde foi o dinheiro"))
      .getAllByRole("listitem")
      .map((row) => (row.querySelector("[style]") as HTMLElement).style.background)
    expect(dots).toEqual(["var(--rec)", "var(--par)", "var(--est)"])
  })

  it("na legenda, da 8ª categoria em diante a bolinha fica cinza, como a fatia Outras", async () => {
    const many = trend("2026-12", {}, Array.from({ length: 8 }, (_, i): [number, number] => [i + 1, (8 - i) * 1_000]))
    await openAnalysis({ "GET /api/trends": [many] })

    const dots = within(await card("Onde foi o dinheiro"))
      .getAllByRole("listitem")
      .map((row) => (row.querySelector("[style]") as HTMLElement).style.background)
    expect(dots).toHaveLength(8)
    expect(new Set(dots.slice(0, 7)).size).toBe(7)
    expect(dots.slice(0, 7)).not.toContain("var(--est)")
    expect(dots[7]).toBe("var(--est)")
  })

  it("ordena a comparação pela maior variação", async () => {
    const before = trend("2026-11", {}, [[6, 10_000], [17, 300_000], [999, 15_000]])
    const after = trend("2026-12", {}, [[6, 30_000], [17, 295_001]])
    await openAnalysis({
      "GET /api/trends": (_: unknown, search: string): Reply => [200, search.endsWith("months=1") ? [before] : [after]],
    })

    const compare = await card("Comparado a")
    await waitFor(() => expect(within(compare).getAllByRole("listitem")).toHaveLength(4))
    const rows = within(compare).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("🛒 Mercado")
    expect(rows[1]).toHaveTextContent("R$ 150,00 → R$ 0,00")
    expect(rows[2]).toHaveTextContent("❔ Outros")
    expect(rows[3]).toHaveTextContent("R$ 3.250,00 → R$ 3.250,01")
    expect(within(rows[3]).getByText("▲ +R$ 0,01")).toHaveClass("text-destructive")
  })

  it("mês comparado sem lançamentos conta como zero", async () => {
    await openAnalysis({
      "GET /api/trends": (_: unknown, search: string): Reply => [200, search.endsWith("months=1") ? [] : series],
    })

    const compare = await card("Comparado a")
    await waitFor(() => expect(within(compare).getAllByRole("listitem")).toHaveLength(3))
    expect(within(compare).getAllByRole("listitem")[2]).toHaveTextContent("R$ 0,00 → R$ 4.000,00")
  })

  it("variação zero aparece em cinza e sem seta", async () => {
    const before = trend("2026-11", {}, [[6, 100_000], [17, 50_000]])
    const after = trend("2026-12", {}, [[6, 50_000], [17, 100_000]])
    await openAnalysis({
      "GET /api/trends": (_: unknown, search: string): Reply => [200, search.endsWith("months=1") ? [before] : [after]],
    })

    const compare = await card("Comparado a")
    await waitFor(() => expect(within(compare).getAllByRole("listitem")).toHaveLength(3))
    const total = within(compare).getAllByRole("listitem")[2]
    expect(total).toHaveTextContent("R$ 1.500,00 → R$ 1.500,00")
    expect(total).not.toHaveTextContent(/[▲▼]/)
    expect(within(total).getByText("R$ 0,00")).toHaveClass("text-muted-foreground")
  })

  it("total do mês sem gasto líquido mostra — no percentual", async () => {
    const refunded = trend("2026-12", {}, [[6, 10_000], [17, -10_000]])
    await openAnalysis({ "GET /api/trends": [refunded] })

    const rows = within(await card("Onde foi o dinheiro")).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("R$ 100,00 · —")
    expect(rows[1]).toHaveTextContent("−R$ 100,00 · —")
  })

  it("total positivo, mesmo de um centavo, mostra o percentual", async () => {
    const cent = trend("2026-12", {}, [[6, 10_001], [17, -10_000]])
    await openAnalysis({ "GET /api/trends": [cent] })

    const rows = within(await card("Onde foi o dinheiro")).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("R$ 100,01 · 1000100%")
  })

  it("mostra toast quando a comparação não carrega", async () => {
    await openAnalysis({
      "GET /api/trends": (_: unknown, search: string): Reply =>
        search.endsWith("months=1") ? [500, { message: "Erro interno." }] : [200, series],
    })

    expect(await screen.findByText("Não foi possível carregar a análise")).toBeInTheDocument()
  })

  it("mês do seletor fora da série conta como zero", async () => {
    await openAnalysis({ "GET /api/trends": (_: unknown, search: string): Reply => [200, search.endsWith("months=1") ? [] : [series[0]]] })

    expect(await card("Onde foi o dinheiro")).toHaveTextContent("Dezembro/26 · R$ 0,00 com o planejado")
    expect(await card("Poupança")).toHaveTextContent("Poupado em dezembro: R$ 0,00 (meta R$ 0,00)")
  })

  it("mostra toast quando a análise não carrega", async () => {
    await openAnalysis({ "GET /api/trends": () => [500, { message: "Erro interno." }] })

    expect(await screen.findByText("Não foi possível carregar a análise")).toBeInTheDocument()
  })

  it("sem lançamentos mostra o card vazio", async () => {
    await openAnalysis({ "GET /api/trends": [] })

    expect(await screen.findByText("Sem lançamentos ainda")).toBeInTheDocument()
    expect(
      screen.getByText("Os gráficos aparecem assim que houver entradas ou gastos até este mês."),
    ).toBeInTheDocument()
    expect(screen.queryByText("Onde foi o dinheiro")).not.toBeInTheDocument()
  })

  it("busca a análise do mês do seletor", async () => {
    const { server } = await openAnalysis()

    await card("Onde foi o dinheiro")
    const searches = server.calls.filter((c) => c.path === "/api/trends").map((c) => c.search)
    expect(searches).toContain("?to=2026-12&months=12")
    expect(searches).toContain("?to=2026-11&months=1")
  })

  it("chip 24M busca 24 meses", async () => {
    const { user, server } = await openAnalysis()
    await card("Gasto mês a mês")
    const searches = () => server.calls.filter((c) => c.path === "/api/trends").map((c) => c.search)

    await user.click(screen.getByRole("tab", { name: "24M" }))
    await waitFor(() => expect(searches()).toContain("?to=2026-12&months=24"))
    await user.click(screen.getByRole("tab", { name: "Tudo" }))
    await waitFor(() => expect(searches()).toContain("?to=2026-12&months=120"))
    expect(searches()).not.toContain("?to=2026-11&months=24")
  })

  it("compara com o mês escolhido no seletor", async () => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    const { user, server } = await openAnalysis()
    const compare = await card("Comparado a")

    await user.click(within(compare).getByRole("combobox"))
    expect(screen.getAllByRole("option")).toHaveLength(24)
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Novembro/26")
    expect(screen.getAllByRole("option")[23]).toHaveTextContent("Dezembro/24")
    await user.click(screen.getByRole("option", { name: "Agosto/26" }))

    await waitFor(() =>
      expect(server.calls.some((c) => c.path === "/api/trends" && c.search === "?to=2026-08&months=1")).toBe(true),
    )
    await waitFor(() => expect(within(compare).getAllByRole("listitem")[0]).toHaveTextContent("▲ +R$ 2.000,00"))
    const rows = within(compare).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("R$ 1.000,00 → R$ 3.000,00")
    expect(rows[1]).toHaveTextContent("R$ 0,00 → R$ 1.000,00")
  })
})

describe("Tela unificada", () => {
  it("mostra Balanço e Gastos lado a lado na aba Mês em tela larga, sem a barra de baixo", async () => {
    setWide(true)
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    const header = screen.getByRole("banner")
    expect(within(header).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Mês", "Análise"])
    expect(within(header).getByRole("tab", { name: "Mês" })).toHaveAttribute("aria-selected", "true")
    expect(within(header).getByText("buck-kit")).toBeInTheDocument()
    expect(screen.queryByRole("navigation", { name: "Navegação" })).not.toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Balanço" })).toBeInTheDocument()
    expect(names(/Recorrentes/)).toEqual(["Academia"])
    // a régua e o resumo ficam só no Balanço
    expect(screen.getAllByRole("img", { name: "Régua do limite" })).toHaveLength(1)
    expect(screen.queryByText("de R$ 3.000,00")).not.toBeInTheDocument()
    // sem o resumo em cima, as ferramentas sobem
    const toolbar = screen.getByRole("searchbox", { name: "Buscar gasto" }).parentElement?.parentElement
    expect(toolbar).toHaveClass("mt-0")
  })

  it("mostra os gastos na aba Mês mesmo sem as categorias", async () => {
    setWide(true)
    renderApp({
      "GET /api/categories": () => {
        throw new Error("offline")
      },
      "GET /api/months/2026-12": withExpenses,
    })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(names(/Recorrentes/)).toEqual(["Academia"])
  })

  it("mostra os gastos com ❔ quando as categorias respondem erro", async () => {
    setWide(true)
    renderApp({ "GET /api/categories": () => [500] as Reply, "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(screen.getByRole("button", { name: "Editar Academia" })).toHaveTextContent("❔")
  })

  it("vai para Mês quando a tela alarga estando em Gastos, e volta para Balanço quando estreita", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await openExpensesTab(user)
    expect(screen.queryByRole("region", { name: "Balanço" })).not.toBeInTheDocument()

    setWide(true)
    expect(within(screen.getByRole("banner")).getByRole("tab", { name: "Mês" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText(/Ainda dá pra gastar/)).toBeInTheDocument()

    setWide(false)
    const nav = screen.getByRole("navigation", { name: "Navegação" })
    expect(within(nav).getByRole("tab", { name: "Balanço" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText(/Ainda dá pra gastar/)).toBeInTheDocument()
  })
})

describe("Filtros", () => {
  const filterCategories: Schemas["Category"][] = [
    { id: 6, emoji: "🛒", name: "Mercado" },
    { id: 17, emoji: "❔", name: "Outros" },
    { id: 7, emoji: "🏋️", name: "Academia" },
    { id: 3, emoji: "🎬", name: "Lazer" },
    { id: 9, emoji: "🎁", name: "Presentes" },
    { id: 5, emoji: "✈️", name: "Viagens" },
  ]
  const recurring = (id: number, name: string, amount_cents: number, category_id: number, more = {}) =>
    expense({ id, kind: "recurring", name, amount_cents, category_id, start_month: "2026-01", ...more })
  const mixed: Schemas["MonthView"] = {
    ...december,
    summary: { ...december.summary, planned_cents: 250_000 },
    expenses: [
      recurring(50, "Spotify", 2_190, 3),
      recurring(51, "iCloud", 1_490, 99),
      recurring(52, "Café", 3_000, 17),
      recurring(53, "Netflix", 5_590, 3, { payment: "debit" }),
      recurring(54, "Academia", 12_990, 7, { payment: "debit" }),
      recurring(55, "Viagem", 200_000, 9, { planned: true }),
      recurring(56, "Curso", 50_000, 7, { planned: true, payment: "debit" }),
      expense({ id: 57, kind: "one_off", name: "Presente mãe", amount_cents: 15_000, category_id: 9, payment: "debit", month: "2026-12", date: "2026-12-02" }),
      expense({ id: 58, kind: "estimate", name: "Mercado", amount_cents: 40_000, category_id: 6, start_month: "2026-12" }),
    ],
  }
  const open = async (routes: Record<string, Route> = {}) => {
    const user = userEvent.setup()
    renderApp({ "GET /api/categories": filterCategories, "GET /api/months/2026-12": mixed, ...routes })
    await openExpensesTab(user)
    return user
  }
  const pick = async (user: ReturnType<typeof userEvent.setup>, label: string, option: string) => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    await user.click(screen.getByRole("combobox", { name: label }))
    await user.click(await screen.findByRole("option", { name: option }))
  }
  const pay = (user: ReturnType<typeof userEvent.setup>, name: "Todos" | "Crédito" | "Débito") =>
    user.click(within(screen.getByRole("tablist", { name: "Pagamento" })).getByRole("tab", { name }))
  const filteredTotal = () => screen.queryByText("Total filtrado")?.parentElement

  it("cada grupo ordena do maior para o menor valor, com o planejado à parte", async () => {
    await open()

    expect(names(/Recorrentes/)).toEqual(["Academia", "Netflix", "Café", "Spotify", "iCloud", "Viagem", "Curso"])
    expect(screen.queryByRole("combobox", { name: "Ordenar por" })).not.toBeInTheDocument()
  })

  it("destaca a categoria ativa e mostra o total filtrado", async () => {
    const user = await open()
    const category = screen.getByRole("combobox", { name: "Filtrar por categoria" })
    expect(category).not.toHaveClass("border-primary")
    expect(category).toHaveTextContent("Categoria")
    expect(screen.getByRole("tab", { name: "Todos" })).toHaveAttribute("aria-selected", "true")
    expect(filteredTotal()).toBeUndefined()

    await pick(user, "Filtrar por categoria", "🏋️ Academia")

    expect(category).toHaveClass("border-primary")
    expect(category).toHaveTextContent("🏋️ Academia")
    expect(filteredTotal()).toHaveClass("text-primary")
    expect(filteredTotal()).toHaveTextContent("Total filtradoLimparR$ 629,90")
  })

  it("filtra por categoria listando só as categorias do mês", async () => {
    const user = await open()

    await user.click(screen.getByRole("combobox", { name: "Filtrar por categoria" }))
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent)
    expect(options).toEqual(["Todas as categorias", "🏋️ Academia", "🎬 Lazer", "🛒 Mercado", "❔ Outros", "🎁 Presentes"])
    await user.click(screen.getByRole("option", { name: "🎬 Lazer" }))

    expect(names(/Recorrentes/)).toEqual(["Netflix", "Spotify"])
    expect(screen.queryByRole("region", { name: /Pontuais/ })).not.toBeInTheDocument()
  })

  it("filtro de pagamento segmentado Todos/Crédito/Débito", async () => {
    const user = await open()

    await pay(user, "Crédito")
    expect(screen.getByRole("tab", { name: "Crédito" })).toHaveAttribute("aria-selected", "true")
    expect(names(/Recorrentes/)).toEqual(["Café", "Spotify", "iCloud", "Viagem"])
    await pay(user, "Débito")
    expect(names(/Recorrentes/)).toEqual(["Academia", "Netflix", "Curso"])
    await pay(user, "Todos")
    expect(filteredTotal()).toBeUndefined()
  })

  it("busca por nome sem diferenciar maiúsculas e acentos, junto com os outros filtros", async () => {
    const user = await open()
    const search = screen.getByRole("searchbox", { name: "Buscar gasto" })
    expect(search).toHaveAttribute("placeholder", "Buscar gasto…")
    expect(search).toHaveAttribute("spellcheck", "false")

    await user.type(search, "CAFE")
    expect(names(/Recorrentes/)).toEqual(["Café"])

    await user.clear(search)
    await user.type(search, "c")
    await pay(user, "Débito")
    expect(names(/Recorrentes/)).toEqual(["Academia", "Curso"])
  })

  it("total filtrado soma os filtrados, o grupo mostra o subtotal e a régua não muda", async () => {
    const user = await open()
    const ruler = screen.getByRole("img", { name: "Régua do limite" }).innerHTML

    await pick(user, "Filtrar por categoria", "🏋️ Academia")

    expect(filteredTotal()).toHaveTextContent("R$ 629,90")
    expect(group(/Recorrentes/)).toHaveTextContent("2 gastosR$ 629,90")
    expect(within(group(/Recorrentes/)).getByText("No limite").nextSibling).toHaveTextContent("R$ 129,90")
    expect(within(group(/Recorrentes/)).getByText("Planejado (fora do limite)").nextSibling).toHaveTextContent("R$ 500,00")
    expect(screen.getByRole("img", { name: "Régua do limite" }).innerHTML).toBe(ruler)
    expect(screen.getByText("R$ 2.450,90")).toBeInTheDocument()
  })

  it("filtro vale para todos os tipos: só aparecem os tipos com resultado", async () => {
    const user = await open()

    await user.type(screen.getByRole("searchbox", { name: "Buscar gasto" }), "presente")

    expect(screen.getAllByRole("region", { name: GROUPS }).map((region) => within(region).getByText(GROUPS).textContent)).toEqual(["Pontuais"])
    expect(names(/Pontuais/)).toEqual(["Presente mãe"])
    expect(screen.getByRole("button", { name: "Recolher tudo" })).toBeInTheDocument()
  })

  it("mostra Nenhum gasto com esses filtros e limpa ao clicar em Limpar Filtros", async () => {
    const user = await open()

    await user.type(screen.getByRole("searchbox", { name: "Buscar gasto" }), "uber")

    expect(screen.queryAllByRole("region", { name: GROUPS })).toHaveLength(0)
    expect(screen.getByText("Nenhum gasto com esses filtros")).toBeInTheDocument()
    expect(screen.getByText("Tente outro nome ou limpe os filtros.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Recolher tudo" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Expandir tudo" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Limpar Filtros" }))

    expect(screen.getByRole("searchbox", { name: "Buscar gasto" })).toHaveValue("")
    expect(names(/Estimativas/)).toEqual(["Mercado"])
    expect(filteredTotal()).toBeUndefined()
  })

  it("o Limpar do total filtrado tira os filtros", async () => {
    const user = await open()
    await pay(user, "Crédito")
    expect(filteredTotal()).toHaveTextContent("R$ 2.466,80")

    await user.click(screen.getByRole("button", { name: "Limpar" }))
    expect(filteredTotal()).toBeUndefined()
    expect(screen.getByRole("tab", { name: "Todos" })).toHaveAttribute("aria-selected", "true")
  })

  it("tipo sem gasto mostra o aviso com o +, e some com filtro", async () => {
    const user = await open({ "GET /api/months/2026-12": { ...mixed, expenses: mixed.expenses.filter((e) => e.kind !== "installment") } })
    expect(within(group(/Parcelamentos/)).getByText("Nenhum parcelamento neste mês.")).toBeInTheDocument()
    expect(within(group(/Parcelamentos/)).getByRole("button", { name: "Adicionar parcelamento" })).toBeInTheDocument()

    await pay(user, "Crédito")

    expect(screen.queryByRole("region", { name: /Parcelamentos/ })).not.toBeInTheDocument()
  })

  it("mantém os filtros ao trocar de mês", async () => {
    const user = await open({ "GET /api/months/2027-01": { ...mixed, month: "2027-01" } })
    await pay(user, "Débito")
    expect(names(/Pontuais/)).toEqual(["Presente mãe"])

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))
    expect(await screen.findByText("Janeiro/27")).toBeInTheDocument()

    expect(screen.getByRole("tab", { name: "Débito" })).toHaveAttribute("aria-selected", "true")
    expect(names(/Recorrentes/)).toEqual(["Academia", "Netflix", "Curso"])
  })
})

describe("Análise: regras dos gráficos", () => {
  it("rótulo do eixo em milhares de reais", () => {
    expect(reais(1_230_000)).toBe("12k")
    expect(reais(150_000)).toBe("2k")
    expect(reais(0)).toBe("0k")
  })

  const name = (id: number) => `cat ${id}`

  it("pizza: uma fatia colorida por categoria, até 7, maior primeiro", () => {
    const slices = pieSlices([{ category_id: 1, cents: 100 }, { category_id: 2, cents: 300 }, { category_id: 3, cents: 200 }], name)
    expect(slices.map((slice) => [slice.id, slice.name, slice.cents])).toEqual([[2, "cat 2", 300], [3, "cat 3", 200], [1, "cat 1", 100]])
    expect(new Set(slices.map((slice) => slice.fill)).size).toBe(3)
    expect(slices.map((slice) => slice.fill)).not.toContain("var(--est)")
  })

  it("pizza: da 8ª categoria em diante vira a fatia Outras, cinza, e estorno fica de fora", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ category_id: i + 1, cents: (10 - i) * 1_000 }))
    const slices = pieSlices([...rows, { category_id: 99, cents: -500 }], name)
    expect(slices).toHaveLength(8)
    expect(slices.slice(0, 7).map((slice) => slice.id)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(slices[7]).toEqual({ id: null, name: "Outras", cents: 3_000 + 2_000 + 1_000, fill: "var(--est)" })
  })

  it("pizza: categoria zerada não vira fatia; um centavo vira, também em Outras", () => {
    expect(pieSlices([{ category_id: 1, cents: 1 }, { category_id: 2, cents: 0 }], name).map((slice) => slice.id)).toEqual([1])
    const rows = Array.from({ length: 8 }, (_, i) => ({ category_id: i + 1, cents: 8 - i }))
    expect(pieSlices(rows, name).at(-1)).toEqual({ id: null, name: "Outras", cents: 1, fill: "var(--est)" })
  })

  it("tooltip dos gráficos: nome da série e valor em reais; série zerada some", () => {
    const format = moneyTooltip({ recurring: { label: "Recorrente" } })
    expect(format(0, "recurring")).toBeNull()
    render(<div data-testid="known">{format(300_000, "recurring")}</div>)
    expect(screen.getByTestId("known")).toHaveTextContent(/^RecorrenteR\$ 3\.000,00$/)
    render(<div data-testid="unknown">{format(150, "Mercado")}</div>)
    expect(screen.getByTestId("unknown")).toHaveTextContent(/^MercadoR\$ 1,50$/)
  })

  it("cor da barra da poupança", () => {
    expect(savingsColor(-1, 0)).toBe("var(--destructive)")
    expect(savingsColor(0, 0)).toBe("var(--positive)")
    expect(savingsColor(930_000, 930_000)).toBe("var(--positive)")
    expect(savingsColor(929_999, 930_000)).toBe("var(--color-saved)")
  })
})
