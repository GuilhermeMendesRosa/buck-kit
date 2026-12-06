import "@testing-library/jest-dom/vitest"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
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
  it("mostra o balanço do mês da URL", async () => {
    renderApp({ "GET /api/months/2026-12": december })

    expect(screen.getByText("Dezembro/26")).toBeInTheDocument()
    expect(await screen.findByText(/Ainda dá pra gastar/)).toHaveTextContent(
      "Ainda dá pra gastar em dezembro",
    )
    expect(screen.getAllByText("R$ 549,10")).toHaveLength(2)
    expect(screen.getByText("Entradas fixas", { selector: "span" }).nextSibling).toHaveTextContent("R$ 8.200,00")
    expect(screen.getByText("R$ 9.300,00")).toBeInTheDocument()
    expect(screen.getByText("R$ 3.000,00")).toBeInTheDocument()
    expect(screen.getByText("R$ 2.450,90")).toBeInTheDocument()
    expect(screen.getAllByText("Salário").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Agosto/24").length).toBeGreaterThan(0)
    expect(screen.getAllByText("18/12").length).toBeGreaterThan(0)
  })

  it("navega para o mês anterior", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "GET /api/months/2026-11": emptyMonth("2026-11"),
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Mês anterior" }))

    expect(screen.getByText("Novembro/26")).toBeInTheDocument()
    expect(window.location.search).toBe("?m=2026-11")
    expect(await screen.findByText("Nenhuma entrada fixa")).toBeInTheDocument()
    expect(server.calls.some((c) => c.path === "/api/months/2026-11")).toBe(true)
  })

  it("lança entrada variável com mês da tela e data de hoje", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "POST /api/incomes": () => [201, { id: 3, name: "PLR", amount_cents: 150_000, kind: "variable" }],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada variável" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.type(within(dialog).getByLabelText("Nome"), "PLR")
    await user.type(within(dialog).getByLabelText("Valor"), "1.500,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar entrada" }))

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

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada variável" })[0])
    let dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    const released = within(dialog).getByLabelText("Vai pro limite")
    expect(released).toHaveValue("")
    expect(released).toHaveAttribute("placeholder", "0,00")
    await user.type(within(dialog).getByLabelText("Nome"), "13º")
    await user.type(within(dialog).getByLabelText("Valor"), "10.000,00")
    await user.type(released, "2.000,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar entrada" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toMatchObject({
      amount_cents: 1_000_000,
      released_cents: 200_000,
    })

    await user.click(screen.getByRole("button", { name: "Editar 13º salário" }))
    dialog = await screen.findByRole("dialog", { name: "Editar entrada" })
    expect(within(dialog).getByLabelText("Vai pro limite")).toHaveValue("4.100,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }))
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
    expect(line("Planejado (fora do limite)")).toHaveTextContent("R$ 5.000,00")
    expect(screen.getByText("Planejado (fora do limite)").parentElement).toHaveClass("border-dashed")
    const card = screen.getByText("Limite").closest("[data-slot=card]")
    expect(card?.textContent).toMatch(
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

  it("lista de variáveis mostra a coluna Pro limite e o texto no celular", async () => {
    renderApp({
      "GET /api/months/2026-12": {
        ...december,
        incomes: [...december.incomes, { ...december.incomes[1], id: 3, name: "PLR", released_cents: 0 }],
      },
    })
    await screen.findByText(/Ainda dá pra gastar/)

    const headers = screen.getAllByRole("columnheader", { name: "Pro limite" })
    expect(headers).toHaveLength(1)
    const table = headers[0].closest("table") as HTMLElement
    const row = within(table).getByText("13º salário").closest("tr") as HTMLElement
    const cells = within(row).getAllByRole("cell")
    expect(cells).toHaveLength(5)
    expect(cells[2]).toHaveTextContent("R$ 4.100,00")
    expect(cells[2]).toHaveClass("text-right", "text-muted-foreground")
    expect(within(table).getByText("Total").closest("tr")).toHaveTextContent("R$ 8.200,00")
    expect(screen.getByRole("button", { name: /13º salário, 18\/12/ })).toHaveTextContent(
      "· R$ 4.100,00 pro limite",
    )
    expect(screen.getByRole("button", { name: /PLR, 18\/12/ })).toHaveTextContent("· R$ 0,00 pro limite")
    expect(screen.getByRole("button", { name: /^Salário/ })).not.toHaveTextContent("pro limite")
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

    await user.click(screen.getAllByRole("button", { name: "Editar meta de poupança" })[0])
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

    await user.click(screen.getAllByRole("button", { name: "Editar meta de poupança" })[0])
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

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada fixa" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.type(within(dialog).getByLabelText("Nome"), "Freela")
    await user.click(within(dialog).getByRole("button", { name: "Salvar entrada" }))

    expect(await screen.findByText("Entrada não salva")).toBeInTheDocument()
    expect(screen.getByText("O valor não pode ser zero.")).toBeInTheDocument()
    expect(screen.getByRole("dialog", { name: "Nova entrada" })).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Nome")).toHaveValue("Freela")
  })

  it("mostra o total que entrou no mês", async () => {
    renderApp({ "GET /api/months/2026-12": december })

    const kpi = (await screen.findByText("Entrou em dezembro")).parentElement?.parentElement
    expect(kpi).toHaveTextContent("R$ 12.300,00")
    expect(kpi).toHaveTextContent("fixo R$ 8.200,00 + variável R$ 4.100,00")
  })

  it("qualquer entrada mostra o total que entrou", async () => {
    const cent = emptyMonth("2026-12")
    renderApp({ "GET /api/months/2026-12": { ...cent, summary: { ...cent.summary, income_cents: 1 } } })

    expect(await screen.findByText("Entrou em dezembro")).toBeInTheDocument()
  })

  it("mês vazio não mostra o total que entrou", async () => {
    renderApp({ "GET /api/months/2026-12": emptyMonth("2026-12") })

    await screen.findByText(/Sem entradas nem meta neste mês/)
    expect(screen.queryByText(/Entrou em/)).not.toBeInTheDocument()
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

describe("Gastos", () => {
  it("mostra os quatro tipos de gasto juntos, sem abas, também ao trocar de mês", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/months/2026-12": withExpenses,
      "GET /api/months/2027-01": { ...withExpenses, month: "2027-01" },
    })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    const kinds = ["Recorrente", "Parcelamento", "Pontual", "Estimativas"]
    expect(screen.getAllByRole("region", { name: /^(Recorrente|Parcelamento|Pontual|Estimativas)$/ }).map((region) => region.querySelector("h2")?.textContent)).toEqual(kinds)
    for (const kind of kinds) expect(screen.queryByRole("tab", { name: kind })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))

    expect(await screen.findByText("Janeiro/27")).toBeInTheDocument()
    for (const kind of kinds) expect(screen.getByRole("region", { name: kind })).toBeInTheDocument()
  })

  it("barra de baixo troca para Gastos", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    const nav = screen.getByRole("navigation", { name: "Navegação" })
    await user.click(within(nav).getByRole("tab", { name: "Gastos" }))

    expect(screen.getByRole("region", { name: /Recorrente/ })).toBeInTheDocument()
  })

  it("lista cada tipo de gasto na sua aba com k/N", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])
    let panel = screen.getByRole("region", { name: /Recorrente/ })
    expect(within(panel).getAllByText("Academia").length).toBeGreaterThan(0)
    expect(within(panel).queryByText("Pneus")).not.toBeInTheDocument()

    panel = screen.getByRole("region", { name: /Parcelamento/ })
    expect(within(panel).getAllByText("Pneus").length).toBeGreaterThan(0)
    expect(within(panel).getAllByText("2 de 4").length).toBeGreaterThan(0)

    panel = screen.getByRole("region", { name: /Pontual/ })
    expect(within(panel).getAllByText("02/12").length).toBeGreaterThan(0)
    expect(within(panel).getAllByText("−R$ 15,30").length).toBeGreaterThan(0)
    expect(within(panel).getAllByText("R$ 33,40").length).toBeGreaterThan(0)

    panel = screen.getByRole("region", { name: /Estimativas/ })
    expect(within(panel).getByText("Previsões que já contam no gasto do mês, até você encerrar.")).toBeInTheDocument()
    expect(within(panel).getAllByText("Mercado").length).toBeGreaterThan(0)
    expect(within(panel).getByRole("button", { name: "Adicionar estimativas" })).toBeInTheDocument()
  })

  it("o botão flutuante do celular também abre o novo gasto em Pontual", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    await user.click(screen.getAllByRole("button", { name: "+ Novo gasto" }).at(-1)!)
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getByRole("tab", { name: /Pontual/ })).toHaveAttribute("aria-selected", "true")
  })

  it("novo gasto vem em Pontual, com Crédito e ❔", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 20 }],
    })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    await user.click(screen.getAllByRole("button", { name: "+ Novo gasto" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getByRole("tab", { name: /Pontual/ })).toHaveAttribute("aria-selected", "true")
    expect(within(dialog).getByText("Entra em Dezembro/26.")).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Pagamento")).toHaveTextContent("Crédito")
    expect(within(dialog).getByLabelText("Categoria")).toHaveTextContent("❔ Outros")
    await user.type(within(dialog).getByLabelText("Nome"), "Padaria")
    await user.type(within(dialog).getByLabelText("Valor"), "12,50")
    await user.click(within(dialog).getByRole("button", { name: "Salvar gasto" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({
      name: "Padaria",
      amount_cents: 1_250,
      kind: "one_off",
      payment: "credit",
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
  it("vai pro grupo Planejado com subtotal, o cabeçalho mostra o planejado e a régua ignora", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withPlanned })
    await screen.findByText(/Ainda dá pra gastar/)
    expect(screen.getByText("Pontual R$ 33,40")).toBeInTheDocument()

    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])
    expect(screen.getByText("+ R$ 5.000,00 planejado (fora do limite)")).toBeInTheDocument()
    const ruler = screen.getByRole("img", { name: "Régua do limite" })
    expect(ruler.querySelector("[data-kind=one_off]")).toHaveStyle({ width: `${(3_340 / 300_000) * 100}%` })

    const panel = screen.getByRole("region", { name: /Pontual/ })
    const table = within(panel).getByRole("table")
    const rows = within(table).getAllByRole("row").map((row) => row.textContent)
    expect(rows.map((text) => text?.replace(/\s/g, " "))).toEqual([
      "NomeDataPagamentoValor",
      "❔Farmácia02/12DébitoR$ 48,70⋯",
      "❔Cashback01/12Crédito−R$ 15,30⋯",
      "No limiteR$ 33,40",
      "Planejado (fora do limite)",
      "❔iPhone04/12DébitoR$ 5.000,00⋯",
      "PlanejadoR$ 5.000,00",
      "Total pontualR$ 5.033,40",
    ])
    const group = within(table).getByText("Planejado (fora do limite)")
    expect(group).toHaveAttribute("colspan", "6")
    expect(group).toHaveClass("text-xs", "font-semibold", "uppercase", "tracking-wide", "text-muted-foreground")

    expect(within(panel).getByRole("heading", { name: "Pontual" }).nextSibling).toHaveTextContent("R$ 5.033,40")
    const mobileLine = within(panel).getByText("Planejado (fora do limite)", { selector: "span" })
    expect(mobileLine.nextSibling).toHaveTextContent("R$ 5.000,00")
    const plannedCard = within(panel).getByRole("button", { name: /^iPhone/ }).closest("[data-slot=card]")
    expect(plannedCard).toHaveClass("border-dashed")
    expect(within(plannedCard as HTMLElement).queryByText("Farmácia")).not.toBeInTheDocument()
  })

  it("aba sem planejado fica como antes", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withPlanned })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    const panel = screen.getByRole("region", { name: /Recorrente/ })
    expect(within(panel).queryByText("No limite")).not.toBeInTheDocument()
    expect(within(panel).queryByText(/Planejado/)).not.toBeInTheDocument()
  })

  it("aba só com planejado não mostra o card vazio no celular", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": { ...withPlanned, expenses: [iphone] } })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    const panel = screen.getByRole("region", { name: /Pontual/ })
    const mobileCards = Array.from(panel.querySelectorAll("[data-slot=card].sm\\:hidden"))
    expect(mobileCards).toHaveLength(1)
    expect(mobileCards[0]).toHaveClass("border-dashed")
  })

  it("mês sem planejado não mostra a linha do cabeçalho", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    expect(screen.queryByText(/planejado \(fora do limite\)/)).not.toBeInTheDocument()
  })

  it("marca gasto novo como planejado pela caixinha", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 20 }],
    })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    await user.click(screen.getAllByRole("button", { name: "+ Novo gasto" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    const planned = within(dialog).getByRole("checkbox", { name: "Gasto planejado (fora do limite)" })
    expect(planned).not.toBeChecked()
    await user.type(within(dialog).getByLabelText("Nome"), "iPhone")
    await user.type(within(dialog).getByLabelText("Valor"), "5.000,00")
    await user.click(planned)
    await user.click(within(dialog).getByRole("button", { name: "Salvar gasto" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "POST")?.body).toMatchObject({ name: "iPhone", planned: true })
  })

  it("edita gasto planejado mantém a caixinha marcada", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withPlanned,
      "PATCH /api/expenses/15": () => [200, iphone],
    })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    await user.click(screen.getByRole("button", { name: "Editar iPhone" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar gasto" })
    expect(within(dialog).getByRole("checkbox", { name: "Gasto planejado (fora do limite)" })).toBeChecked()
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ planned: true })
  })

  it("entrada não tem a caixinha de planejado", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada variável" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument()
  })
})

describe("Edição e erros", () => {
  const openExpenses = async (user: ReturnType<typeof userEvent.setup>, tab: RegExp) => {
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])
    return screen.getByRole("region", { name: tab })
  }

  it("abre o mês corrente quando a URL não tem ?m=", async () => {
    window.history.replaceState(null, "", "/")
    const server = renderApp({ "GET /api/months/2026-12": december })

    expect(screen.getByText("Dezembro/26")).toBeInTheDocument()
    await screen.findByText(/Ainda dá pra gastar/)
    expect(server.calls.some((c) => c.path === "/api/months/2026-12")).toBe(true)
  })

  it("navega para o próximo mês", async () => {
    const user = userEvent.setup()
    renderApp({
      "GET /api/months/2026-12": december,
      "GET /api/months/2027-01": emptyMonth("2027-01"),
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))

    expect(screen.getByText("Janeiro/27")).toBeInTheDocument()
    expect(window.location.search).toBe("?m=2027-01")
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

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada fixa" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.type(within(dialog).getByLabelText("Nome"), "Freela")
    await user.type(within(dialog).getByLabelText("Valor"), "100")
    await user.click(within(dialog).getByRole("button", { name: "Salvar entrada" }))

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

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada fixa" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.type(within(dialog).getByLabelText("Nome"), "Freela")
    await user.type(within(dialog).getByLabelText("Valor"), "12.50")
    await user.click(within(dialog).getByRole("button", { name: "Salvar entrada" }))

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
    const value = within(dialog).getByLabelText("Valor")
    expect(value).toHaveValue("8.200,00")
    await user.clear(value)
    await user.type(value, "8.500,00")
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    const patch = server.calls.find((c) => c.method === "PATCH")
    expect(patch?.search).toBe("?month=2026-12")
    expect(patch?.body).toEqual({ name: "Salário", amount_cents: 850_000 })
  })

  it("apaga a entrada variável pela lista do celular", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": december,
      "DELETE /api/incomes/2": () => [204],
    })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getByRole("button", { name: /13º salário, 18\/12/ }))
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
    await openExpenses(user, /Recorrente/)

    await user.click(screen.getByRole("button", { name: "Editar Academia" }))
    let dialog = await screen.findByRole("dialog", { name: "Editar recorrente" })
    expect(dialog).toHaveTextContent("As mudanças valem de Dezembro/26 em diante.")
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }))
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

  it("o + do card Parcelamento abre o novo gasto em Parcelas, com a parcela do mês e a última", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 21 }],
    })
    const panel = await openExpenses(user, /Parcelamento/)

    await user.click(within(panel).getByRole("button", { name: "Adicionar parcelamento" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getByRole("tab", { name: /Parcelas/ })).toHaveAttribute("aria-selected", "true")
    await user.type(within(dialog).getByLabelText("Nome"), "Cadeira")
    await user.type(within(dialog).getByLabelText("Valor da parcela"), "200")
    expect(dialog).not.toHaveTextContent("A última parcela")
    await user.type(within(dialog).getByLabelText("Nº de parcelas"), "3")
    expect(dialog).toHaveTextContent(
      "Em Dezembro/26 aparece como 1 de 3. A última parcela cai em Fevereiro/27.",
    )
    await user.click(within(dialog).getByRole("button", { name: "Salvar gasto" }))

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
    await openExpenses(user, /Parcelamento/)

    await user.click(screen.getByRole("button", { name: "Editar Pneus" }))
    let dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(dialog).toHaveTextContent("As mudanças valem para todas as parcelas.")
    expect(dialog).toHaveTextContent(
      "Em Dezembro/26 aparece como 2 de 4. A última parcela cai em Fevereiro/27.",
    )
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }))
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
    await openExpenses(user, /Parcelamento/)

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

    const panel = screen.getByRole("region", { name: /Parcelamento/ })
    expect(await within(panel).findByText("+4 antecipadas · −R$ 40,00")).toBeInTheDocument()
    const row = within(panel).getByText("Notebook", { selector: "td" }).closest("tr") as HTMLElement
    expect(within(row).getByText("R$ 2.210,00")).toBeInTheDocument()
    const footer = within(panel).getByText("Total parcelado no mês").closest("tr") as HTMLElement
    expect(within(footer).getByText("R$ 2.522,50")).toBeInTheDocument()
    expect(within(panel).getByText("3 de 12 · +4 antecipadas, crédito")).toBeInTheDocument()
  })

  it("desfaz a antecipação do mês", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": { ...withExpenses, expenses: [prepaidNotebook] },
      "DELETE /api/prepayments/7": () => [204],
    })
    await openExpenses(user, /Parcelamento/)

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
    await openExpenses(user, /Parcelamento/)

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

  it("parcelamento que não cai no mês da tela avisa no diálogo", async () => {
    const user = userEvent.setup()
    const old = expense({
      id: 30, kind: "installment", name: "Notebook", amount_cents: 50_000,
      start_month: "2025-01", installments: 24, installment: { number: 24, total: 24, prepaid: 0 },
    })
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [old] } })
    await openExpenses(user, /Parcelamento/)

    await user.click(screen.getByRole("button", { name: /^Notebook/ }))
    const dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(within(dialog).getByLabelText("1ª parcela em")).toHaveTextContent("Jan/25")
    await user.clear(within(dialog).getByLabelText("Nº de parcelas"))
    await user.type(within(dialog).getByLabelText("Nº de parcelas"), "12")
    expect(dialog).toHaveTextContent(
      "Não aparece em Dezembro/26. A última parcela cai em Dezembro/25.",
    )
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
    await openExpenses(user, /Pontual/)

    await user.click(screen.getByRole("button", { name: "Editar Farmácia" }))
    let dialog = await screen.findByRole("dialog", { name: "Editar gasto" })
    expect(dialog).toHaveTextContent("Entra em Dezembro/26.")
    await user.click(within(dialog).getByRole("button", { name: "Salvar" }))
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
    dialog = await screen.findByRole("dialog", { name: "Editar gasto" })
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    await user.click(screen.getByRole("button", { name: /^Farmácia/ }))
    dialog = await screen.findByRole("dialog", { name: "Editar gasto" })
    await user.click(within(dialog).getByRole("button", { name: "Apagar" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.find((c) => c.method === "DELETE")?.path).toBe("/api/expenses/12")
  })
})

describe("Diálogos", () => {
  it("troca o tipo da entrada nova e mostra os campos do tipo", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada fixa" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    expect(within(dialog).getByLabelText("Começa em")).toHaveTextContent("Dez/26")
    expect(within(dialog).queryByLabelText("Data")).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole("tab", { name: "Variável" }))
    expect(within(dialog).getByLabelText("Data")).toHaveValue("2026-12-03")
    expect(within(dialog).getByLabelText("Mês")).toHaveTextContent("Dez/26")
    expect(within(dialog).queryByLabelText("Começa em")).not.toBeInTheDocument()
  })

  it("fecha a meta de poupança com Esc sem salvar", async () => {
    const user = userEvent.setup()
    const server = renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("button", { name: "Editar meta de poupança" })[0])
    await screen.findByRole("dialog", { name: "Meta de poupança" })
    await user.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(server.calls.some((c) => c.method === "PUT")).toBe(false)
  })
})

describe("Valores e totais", () => {
  it("manda valor negativo (cashback) e 0 quando o valor não é número", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [201, { id: 22 }],
    })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    for (const typed of ["-15,30", "abc"]) {
      await user.click(screen.getAllByRole("button", { name: "+ Novo gasto" })[0])
      const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
      await user.type(within(dialog).getByLabelText("Nome"), "Cashback")
      await user.type(within(dialog).getByLabelText("Valor"), typed)
      await user.click(within(dialog).getByRole("button", { name: "Salvar gasto" }))
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    }

    const posts = server.calls.filter((c) => c.method === "POST")
    expect(posts.map((c) => (c.body as { amount_cents: number }).amount_cents)).toEqual([-1_530, 0])
  })

  it("mostra o total de cada tipo na legenda, zerado quando não há gasto", async () => {
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    for (const label of ["Recorrente", "Parcelas", "Pontual", "Estimativas"]) {
      expect(screen.getByText(`${label} R$ 0,00`)).toBeInTheDocument()
    }
  })

  it("soma o rodapé da tabela com o cashback descontado", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    const footer = screen.getByText("Total pontual").closest("tr") as HTMLElement
    expect(within(footer).getByText("R$ 33,40")).toBeInTheDocument()
  })

  it("parcelamento antigo mostra a parcela do mês no diálogo", async () => {
    const user = userEvent.setup()
    const old = expense({
      id: 30, kind: "installment", name: "Notebook", amount_cents: 50_000,
      start_month: "2025-01", installments: 24, installment: { number: 24, total: 24, prepaid: 0 },
    })
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [old] } })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    await user.click(screen.getByRole("button", { name: "Editar Notebook" }))
    const dialog = await screen.findByRole("dialog", { name: "Editar parcelamento" })
    expect(dialog).toHaveTextContent(
      "Em Dezembro/26 aparece como 24 de 24. A última parcela cai em Dezembro/26.",
    )
    expect(dialog).not.toHaveTextContent("Antecipar parcelas")
  })

  it("o mês do lançamento oferece 12 meses para trás e 12 para frente", async () => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada fixa" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    await user.click(within(dialog).getByLabelText("Começa em"))
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent)

    expect(options).toHaveLength(25)
    expect(options[0]).toBe("Dez/25")
    expect(options[24]).toBe("Dez/27")
  })
})

describe("Contrato visual do mockup", () => {
  const view = (fields: Partial<Schemas["MonthView"]>, summary: Partial<Schemas["MonthSummary"]> = {}) => ({
    ...emptyMonth("2026-12"),
    ...fields,
    summary: { ...emptyMonth("2026-12").summary, ...summary },
  })
  const goTo = async (user: ReturnType<typeof userEvent.setup>, tab: RegExp) => {
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])
    return screen.getByRole("region", { name: tab })
  }
  const pickOption = async (user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, name: string) => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    await user.click(trigger)
    await user.click(await screen.findByRole("option", { name }))
  }

  it("mês vazio mostra o cartão apagado e o convite para lançar o salário", async () => {
    renderApp({ "GET /api/months/2026-12": emptyMonth("2026-12") })

    expect(await screen.findByText(/Sem entradas nem meta neste mês/)).toBeInTheDocument()
    expect(screen.getByText("R$ 0,00")).toHaveClass("text-muted-foreground/50")
    expect(screen.queryByText("Entradas")).not.toBeInTheDocument()
  })

  it("mês só com meta ou só com gasto não é vazio", async () => {
    const goalOnly = view({}, { savings_goal_cents: 100_000, limit_cents: -100_000, remaining_cents: -100_000 })
    const expenseOnly = view(
      { expenses: [expense({ id: 40, kind: "one_off", name: "Pão", amount_cents: 1_000, month: "2026-12", date: "2026-12-01" })] },
      { spent_cents: 1_000, remaining_cents: -1_000 },
    )
    for (const month of [goalOnly, expenseOnly]) {
      renderApp({ "GET /api/months/2026-12": month })
      expect(await screen.findByText("− Meta de poupança")).toBeInTheDocument()
      expect(screen.queryByText(/Sem entradas nem meta/)).not.toBeInTheDocument()
      cleanup()
    }
  })

  it("conta do mês destaca as linhas de total e o Restante não fica apagado", async () => {
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(screen.getByText("Limite").parentElement).toHaveClass("border-t")
    expect(screen.getByText("Entradas fixas", { selector: "span" }).parentElement).not.toHaveClass("border-t")
    expect(screen.getAllByText("R$ 549,10")[0]).not.toHaveClass("text-muted-foreground/50")
  })

  it("diálogos não têm o X de fechar", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("button", { name: "Editar meta de poupança" })[0])
    let dialog = await screen.findByRole("dialog", { name: "Meta de poupança" })
    expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }))

    await user.click(screen.getByRole("button", { name: "Editar Salário" }))
    dialog = await screen.findByRole("dialog", { name: "Editar entrada" })
    expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument()
  })

  it("?m= inválido abre o mês corrente", async () => {
    window.history.replaceState(null, "", "/?m=2026-13")
    renderApp({ "GET /api/months/2026-12": december })

    expect(screen.getByText("Dezembro/26")).toBeInTheDocument()
    await screen.findByText(/Ainda dá pra gastar/)
  })

  it("mostra o emoji da categoria, ou ❔ quando ela não existe", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    let panel = await goTo(user, /Estimativas/)
    expect(within(panel).getAllByText("🛒").length).toBeGreaterThan(0)
    panel = await goTo(user, /Recorrente/)
    expect(within(panel).getAllByText("❔").length).toBeGreaterThan(0)
  })

  it("cabeçalho do card mostra o total do tipo e a lista do celular o detalhe", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    let panel = await goTo(user, /Recorrente/)
    expect(within(panel).getByRole("heading", { name: "Recorrente" }).nextSibling).toHaveTextContent("R$ 129,90")
    expect(within(panel).getByText("desde Janeiro/25, crédito")).toBeInTheDocument()
    panel = await goTo(user, /Parcelamento/)
    expect(within(panel).getByRole("heading", { name: "Parcelamento" }).nextSibling).toHaveTextContent("R$ 312,50")
    expect(within(panel).getByText("2 de 4, crédito")).toBeInTheDocument()
    panel = await goTo(user, /Pontual/)
    expect(within(panel).getByText("02/12, débito")).toBeInTheDocument()
    panel = await goTo(user, /Estimativas/)
    expect(within(panel).getByRole("heading", { name: "Estimativas" }).nextSibling).toHaveTextContent("R$ 400,00")
    expect(within(panel).getAllByRole("list")[0].closest("[data-slot=card]")).toHaveClass("border-dashed")
    panel = await goTo(user, /Recorrente/)
    expect(within(panel).getAllByRole("list")[0].closest("[data-slot=card]")).not.toHaveClass("border-dashed")
  })

  it("pagamento em texto simples, valor negativo em verde", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    const panel = await goTo(user, /Pontual/)
    const row = within(panel).getByText("Farmácia", { selector: "td" }).closest("tr") as HTMLElement
    expect(within(row).getByText("Débito")).not.toHaveClass("text-muted-foreground")
    expect(within(row).getByText("02/12")).toHaveClass("text-muted-foreground")
    expect(within(row).getByText("R$ 48,70")).not.toHaveClass("text-positive")
    expect(within(panel).getAllByText("−R$ 15,30")[0]).toHaveClass("text-positive")
  })

  it("trilha de parcelas pinta as vencidas e afina com mais de 6", async () => {
    const user = userEvent.setup()
    const six = expense({
      id: 31, kind: "installment", name: "Sofá", amount_cents: 10_000,
      start_month: "2026-12", installments: 6, installment: { number: 1, total: 6, prepaid: 0 },
    })
    const seven = expense({
      id: 32, kind: "installment", name: "TV", amount_cents: 10_000,
      start_month: "2026-12", installments: 7, installment: { number: 1, total: 7, prepaid: 0 },
    })
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [...withExpenses.expenses, six, seven] } })
    await screen.findByText(/Ainda dá pra gastar/)
    const panel = await goTo(user, /Parcelamento/)

    const squares = (name: string) =>
      Array.from(
        (within(panel).getByText(name, { selector: "td" }).closest("tr") as HTMLElement).querySelectorAll("i"),
      )
    const pneus = squares("Pneus")
    expect(pneus.map((square) => square.classList.contains("bg-par"))).toEqual([true, true, false, false])
    expect(pneus[0]).toHaveClass("w-3")
    expect(squares("Sofá")[0]).toHaveClass("w-3")
    expect(squares("TV")[0]).toHaveClass("w-1.5")
  })

  it("trilha marca as parcelas antecipadas", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [prepaidNotebook] } })
    await screen.findByText(/Ainda dá pra gastar/)
    const panel = await goTo(user, /Parcelamento/)

    const row = within(panel).getByText("Notebook", { selector: "td" }).closest("tr") as HTMLElement
    expect(within(row).getByText("3 de 12")).toBeInTheDocument()
    const kinds = Array.from(row.querySelectorAll("i")).map((square) =>
      square.classList.contains("bg-par") ? "paga" : square.classList.contains("outline-par") ? "antecipada" : "falta",
    )
    expect(kinds).toEqual([
      ...Array(3).fill("paga"),
      ...Array(5).fill("falta"),
      ...Array(4).fill("antecipada"),
    ])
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
    const over = view(
      {
        expenses: [
          expense({ id: 50, kind: "recurring", name: "Aluguel", amount_cents: 6_000, start_month: "2026-12" }),
          expense({ id: 51, kind: "installment", name: "Bala", amount_cents: 1, start_month: "2026-12", installments: 1, installment: { number: 1, total: 1, prepaid: 0 } }),
          expense({ id: 52, kind: "one_off", name: "Cashback", amount_cents: -500, month: "2026-12", date: "2026-12-01" }),
          expense({ id: 53, kind: "estimate", name: "Mercado", amount_cents: 6_000, start_month: "2026-12" }),
        ],
      },
      { income_cents: 10_000, limit_cents: 10_000, spent_cents: 11_501, remaining_cents: -1_501 },
    )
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
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    expect(screen.getByRole("region", { name: /Estimativas/ }).querySelector("i")).toHaveClass("outline-est")
    expect(screen.getByRole("region", { name: /Recorrente/ }).querySelector("i")).not.toHaveClass("outline-est")
  })

  it("abas de tipo do diálogo: bolinhas só no gasto; entrada fixa sem pagamento", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    await user.click(screen.getAllByRole("button", { name: "Adicionar entrada fixa" })[0])
    let dialog = await screen.findByRole("dialog", { name: "Nova entrada" })
    expect(within(dialog).getByRole("tab", { name: "Fixa" }).querySelector("i")).toBeNull()
    expect(within(dialog).queryByLabelText("Pagamento")).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }))

    await goTo(user, /Recorrente/)
    await user.click(screen.getByRole("button", { name: "Adicionar recorrente" }))
    dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    expect(within(dialog).getByRole("tab", { name: /Recorrente/ }).querySelector("i")).not.toBeNull()
    expect(within(dialog).getByLabelText("Começa em")).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Pagamento")).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }))

    await user.click(screen.getByRole("button", { name: "Editar Academia" }))
    dialog = await screen.findByRole("dialog", { name: "Editar recorrente" })
    expect(within(dialog).getByLabelText("Pagamento")).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Categoria")).toBeInTheDocument()
    expect(within(dialog).queryByLabelText("Começa em")).not.toBeInTheDocument()
  })

  it("parcelamento: 1x, começo no mês seguinte e N vazio", async () => {
    const user = userEvent.setup()
    const server = renderApp({
      "GET /api/months/2026-12": withExpenses,
      "POST /api/expenses": () => [422, { message: "O número de parcelas deve ser pelo menos 1." }],
    })
    await screen.findByText(/Ainda dá pra gastar/)
    await goTo(user, /Parcelamento/)

    await user.click(screen.getByRole("button", { name: "Adicionar parcelamento" }))
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    await user.type(within(dialog).getByLabelText("Nome"), "Fone")
    await user.type(within(dialog).getByLabelText("Valor da parcela"), "90")
    await user.type(within(dialog).getByLabelText("Nº de parcelas"), "1")
    expect(dialog).toHaveTextContent("Em Dezembro/26 aparece como 1 de 1. A última parcela cai em Dezembro/26.")

    await pickOption(user, within(dialog).getByLabelText("1ª parcela em"), "Jan/27")
    expect(dialog).toHaveTextContent("Não aparece em Dezembro/26. A última parcela cai em Janeiro/27.")

    await user.clear(within(dialog).getByLabelText("Nº de parcelas"))
    await user.click(within(dialog).getByRole("button", { name: "Salvar gasto" }))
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
    await goTo(user, /Pontual/)

    await user.click(screen.getAllByRole("button", { name: "+ Novo gasto" })[0])
    const dialog = await screen.findByRole("dialog", { name: "Novo gasto" })
    await pickOption(user, within(dialog).getByLabelText("Mês"), "Jan/27")
    expect(within(dialog).getByText("Entra em Janeiro/27.")).toBeInTheDocument()
  })

  it("o rodapé do celular mostra ícone e rótulo; as abas do cabeçalho, só o rótulo", async () => {
    renderApp({ "GET /api/months/2026-12": december })
    await screen.findByText(/Ainda dá pra gastar/)

    const barTabs = within(screen.getByRole("navigation", { name: "Navegação" })).getAllByRole("tab")
    expect(barTabs.map((tab) => tab.querySelector("svg") !== null)).toEqual([true, true, true])
    const headerTabs = within(screen.getByRole("banner")).getAllByRole("tab")
    expect(headerTabs.map((tab) => tab.querySelector("svg") !== null)).toEqual([false, false, false])
  })
})

describe("Cor do valor", () => {
  it("só valor negativo fica verde; zero não", async () => {
    const user = userEvent.setup()
    const zero = expense({ id: 60, kind: "one_off", name: "Brinde", amount_cents: 0, month: "2026-12", date: "2026-12-01" })
    renderApp({ "GET /api/months/2026-12": { ...withExpenses, expenses: [...withExpenses.expenses, zero] } })
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])

    const row = screen.getByText("Brinde", { selector: "td" }).closest("tr") as HTMLElement
    expect(within(row).getByText("R$ 0,00")).not.toHaveClass("text-positive")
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
  it("mostra Balanço e Gastos lado a lado na aba Mês em tela larga", async () => {
    setWide(true)
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    const nav = screen.getByRole("navigation", { name: "Navegação" })
    expect(within(nav).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Mês", "Análise"])
    expect(within(nav).getByRole("tab", { name: "Mês" })).toHaveAttribute("aria-selected", "true")
    const panel = screen.getByRole("region", { name: /Recorrente/ })
    expect(within(panel).getByRole("table")).toHaveTextContent("Academia")
    expect(screen.getByRole("main")).toHaveClass("max-w-7xl")
    const hero = screen.getAllByText("R$ 549,10")[0]
    expect(hero).toHaveClass("sm:text-6xl")
    expect(hero).not.toHaveClass("sm:text-[76px]")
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

    const panel = screen.getByRole("region", { name: /Recorrente/ })
    expect(within(panel).getByRole("table")).toHaveTextContent("Academia")
  })

  it("mostra os gastos com ❔ quando as categorias respondem erro", async () => {
    setWide(true)
    renderApp({ "GET /api/categories": () => [500] as Reply, "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)

    const panel = screen.getByRole("region", { name: /Recorrente/ })
    expect(within(panel).getByRole("table")).toHaveTextContent("❔")
  })

  it("esconde o cabeçalho Gasto no mês na tela unificada", async () => {
    setWide(true)
    renderApp({ "GET /api/months/2026-12": withPlanned })
    await screen.findByText(/Ainda dá pra gastar/)

    expect(screen.getAllByRole("img", { name: "Régua do limite" })).toHaveLength(1)
    expect(screen.queryByText("+ R$ 5.000,00 planejado (fora do limite)")).not.toBeInTheDocument()
  })

  it("vai para Mês quando a tela alarga estando em Gastos, e volta para Balanço quando estreita", async () => {
    const user = userEvent.setup()
    renderApp({ "GET /api/months/2026-12": withExpenses })
    await screen.findByText(/Ainda dá pra gastar/)
    const nav = () => screen.getByRole("navigation", { name: "Navegação" })
    await user.click(within(nav()).getByRole("tab", { name: "Gastos" }))
    expect(screen.getByRole("main")).toHaveClass("max-w-5xl")

    setWide(true)
    expect(within(nav()).getByRole("tab", { name: "Mês" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText(/Ainda dá pra gastar/)).toBeInTheDocument()

    setWide(false)
    expect(within(nav()).getByRole("tab", { name: "Balanço" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText(/Ainda dá pra gastar/)).toBeInTheDocument()
    expect(screen.getAllByText("R$ 549,10")[0]).toHaveClass("sm:text-[76px]")
  })
})

describe("Filtros e ordenação", () => {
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
    await screen.findByText(/Ainda dá pra gastar/)
    await user.click(screen.getAllByRole("tab", { name: "Gastos" })[0])
    return user
  }
  const panel = (tab: RegExp) => screen.getByRole("region", { name: tab })
  /** Nomes na ordem da tabela do desktop. */
  const names = (tab = /Recorrente/) =>
    within(within(panel(tab)).getByRole("table"))
      .getAllByRole("button", { name: /^Editar / })
      .map((button) => button.getAttribute("aria-label")?.replace("Editar ", ""))
  const pick = async (user: ReturnType<typeof userEvent.setup>, label: string, option: string) => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
    await user.click(screen.getByRole("combobox", { name: label }))
    await user.click(await screen.findByRole("option", { name: option }))
  }

  it("ordena por categoria por padrão, depois por maior valor", async () => {
    await open()

    expect(names()).toEqual(["Academia", "Netflix", "Spotify", "Café", "iCloud", "Curso", "Viagem"])
    expect(screen.getByRole("combobox", { name: "Ordenar por" })).toHaveTextContent("Categoria")
  })

  it("gasto sem categoria vai para o fim na ordenação por categoria, mesmo sendo o maior", async () => {
    await open({
      "GET /api/months/2026-12": { ...mixed, expenses: [...mixed.expenses, recurring(60, "Seguro", 99_000, 99)] },
    })

    expect(names()).toEqual(["Academia", "Netflix", "Spotify", "Café", "Seguro", "iCloud", "Curso", "Viagem"])
  })

  it("gasto sem categoria vai para o fim mesmo chegando antes dos outros", async () => {
    await open({
      "GET /api/months/2026-12": { ...mixed, expenses: [recurring(60, "Seguro", 99_000, 99), ...mixed.expenses] },
    })

    expect(names()).toEqual(["Academia", "Netflix", "Spotify", "Café", "Seguro", "iCloud", "Curso", "Viagem"])
  })

  it("destaca os filtros ativos e o total filtrado", async () => {
    const user = await open()
    const search = screen.getByRole("textbox", { name: "Buscar gasto" })
    const category = screen.getByRole("combobox", { name: "Filtrar por categoria" })
    const payment = screen.getByRole("combobox", { name: "Filtrar por pagamento" })
    const footerLabel = () => within(panel(/Recorrente/)).getByRole("table").querySelector("tfoot td:nth-child(2)")
    const footerAmount = () => within(panel(/Recorrente/)).getByRole("table").querySelector("tfoot td:nth-child(3)")
    const mobileAmount = () => screen.getByText("Total filtrado", { selector: "span" }).nextSibling?.lastChild
    expect(search).not.toHaveClass("border-primary")
    expect(category).not.toHaveClass("border-primary")
    expect(category).toHaveTextContent("Categoria")
    expect(payment).not.toHaveClass("border-primary")
    expect(footerLabel()).toHaveTextContent("Total recorrente")
    expect(footerLabel()).not.toHaveClass("text-primary")
    expect(footerAmount()).not.toHaveClass("text-primary")
    expect(screen.queryByText("Total filtrado", { selector: "span" })).not.toBeInTheDocument()

    await user.type(search, "a")
    await pick(user, "Filtrar por categoria", "🏋️ Academia")
    await pick(user, "Filtrar por pagamento", "Débito")

    expect(search).toHaveClass("border-primary")
    expect(category).toHaveClass("border-primary")
    expect(category).toHaveTextContent("🏋️ Academia")
    expect(category).not.toHaveTextContent("Todas as categorias")
    expect(payment).toHaveClass("border-primary")
    expect(footerLabel()).toHaveTextContent("Total filtrado")
    expect(footerLabel()).toHaveClass("text-primary")
    expect(footerAmount()).toHaveClass("text-primary")
    expect(mobileAmount()).toHaveClass("text-primary")
  })

  it("ordena por valor e por nome ao trocar o Ordenar por, dentro de cada grupo", async () => {
    const user = await open()

    await pick(user, "Ordenar por", "Valor (maior primeiro)")
    expect(names()).toEqual(["Academia", "Netflix", "Café", "Spotify", "iCloud", "Viagem", "Curso"])
    expect(screen.queryByRole("button", { name: "Limpar filtros" })).not.toBeInTheDocument()

    await pick(user, "Ordenar por", "Nome (A–Z)")
    expect(names()).toEqual(["Academia", "Café", "iCloud", "Netflix", "Spotify", "Curso", "Viagem"])
  })

  it("filtra por categoria listando só as categorias do mês", async () => {
    const user = await open()

    await user.click(screen.getByRole("combobox", { name: "Filtrar por categoria" }))
    const options = (await screen.findAllByRole("option")).map((option) => option.textContent)
    expect(options).toEqual(["Todas as categorias", "🏋️ Academia", "🎬 Lazer", "🛒 Mercado", "❔ Outros", "🎁 Presentes"])
    await user.click(screen.getByRole("option", { name: "🎬 Lazer" }))

    expect(names()).toEqual(["Netflix", "Spotify"])
    expect(screen.queryByRole("region", { name: /Pontual/ })).not.toBeInTheDocument()
  })

  it("filtra por pagamento crédito e débito", async () => {
    const user = await open()

    await pick(user, "Filtrar por pagamento", "Crédito")
    expect(names()).toEqual(["Spotify", "Café", "iCloud", "Viagem"])
    await pick(user, "Filtrar por pagamento", "Débito")
    expect(names()).toEqual(["Academia", "Netflix", "Curso"])
  })

  it("busca por nome sem diferenciar maiúsculas e acentos, junto com os outros filtros", async () => {
    const user = await open()

    await user.type(screen.getByRole("textbox", { name: "Buscar gasto" }), "CAFE")
    expect(names()).toEqual(["Café"])

    await user.clear(screen.getByRole("textbox", { name: "Buscar gasto" }))
    await user.type(screen.getByRole("textbox", { name: "Buscar gasto" }), "c")
    await pick(user, "Filtrar por pagamento", "Débito")
    expect(names()).toEqual(["Academia", "Curso"])
  })

  it("mostra Total filtrado com a soma dos filtrados e mantém a régua", async () => {
    const user = await open()
    const ruler = screen.getByRole("img", { name: "Régua do limite" }).innerHTML

    await pick(user, "Filtrar por categoria", "🏋️ Academia")

    const footer = within(panel(/Recorrente/)).getByText("Total filtrado", { selector: "td" }).closest("tr") as HTMLElement
    expect(footer).toHaveTextContent("R$ 629,90")
    const table = within(panel(/Recorrente/)).getByRole("table")
    expect(within(table).getByText("No limite").nextSibling).toHaveTextContent("R$ 129,90")
    expect(within(table).getByText("Planejado").nextSibling).toHaveTextContent("R$ 500,00")
    expect(screen.queryByText("Total recorrente")).not.toBeInTheDocument()
    expect(screen.getByRole("img", { name: "Régua do limite" }).innerHTML).toBe(ruler)
    expect(screen.getByText("R$ 2.450,90")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Limpar filtros" })).toBeInTheDocument()
  })

  it("filtro vale para todos os tipos: só aparecem os tipos com resultado", async () => {
    const user = await open()

    await user.type(screen.getByRole("textbox", { name: "Buscar gasto" }), "presente")

    expect(screen.getAllByRole("region", { name: /^(Recorrente|Parcelamento|Pontual|Estimativas)$/ }).map((region) => region.querySelector("h2")?.textContent)).toEqual(["Pontual"])
    expect(names(/Pontual/)).toEqual(["Presente mãe"])
  })

  it("mostra Nenhum gasto com esses filtros e limpa ao clicar em Limpar filtros", async () => {
    const user = await open()

    await user.type(screen.getByRole("textbox", { name: "Buscar gasto" }), "uber")

    expect(screen.queryAllByRole("region", { name: /^(Recorrente|Parcelamento|Pontual|Estimativas)$/ })).toHaveLength(0)
    expect(screen.getByText("Nenhum gasto com esses filtros")).toBeInTheDocument()
    expect(screen.queryByText("Nenhuma estimativa neste mês")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Adicionar estimativas" })).not.toBeInTheDocument()
    const empty = screen.getByText("Nenhum gasto com esses filtros").parentElement as HTMLElement
    await user.click(within(empty).getByRole("button", { name: "Limpar filtros" }))

    expect(screen.getByRole("textbox", { name: "Buscar gasto" })).toHaveValue("")
    expect(names(/Estimativas/)).toEqual(["Mercado"])
    expect(screen.queryByRole("button", { name: "Limpar filtros" })).not.toBeInTheDocument()
  })

  it("tipo sem gasto mostra o card vazio com o +, e some com filtro", async () => {
    const user = await open({ "GET /api/months/2026-12": { ...mixed, expenses: mixed.expenses.filter((e) => e.kind !== "installment") } })
    expect(within(panel(/Parcelamento/)).getByText("Nenhum parcelamento neste mês")).toBeInTheDocument()
    expect(within(panel(/Parcelamento/)).getByRole("button", { name: "Adicionar parcelamento" })).toBeInTheDocument()

    await pick(user, "Filtrar por pagamento", "Crédito")

    expect(screen.queryByRole("region", { name: /Parcelamento/ })).not.toBeInTheDocument()
  })

  it("mantém os filtros ao trocar de mês", async () => {
    const user = await open({ "GET /api/months/2027-01": { ...mixed, month: "2027-01" } })
    await pick(user, "Filtrar por pagamento", "Débito")
    expect(names(/Pontual/)).toEqual(["Presente mãe"])

    await user.click(screen.getByRole("button", { name: "Próximo mês" }))
    expect(await screen.findByText("Janeiro/27")).toBeInTheDocument()

    expect(screen.getByRole("combobox", { name: "Filtrar por pagamento" })).toHaveTextContent("Débito")
    expect(names()).toEqual(["Academia", "Netflix", "Curso"])
  })

  it("mostra os controles de filtro no celular e o total filtrado na lista", async () => {
    const user = await open()
    const heading = () => within(panel(/Recorrente/)).getByRole("heading", { name: "Recorrente" })
    expect(heading().nextSibling).toHaveTextContent("R$ 2.752,60")

    await pick(user, "Filtrar por pagamento", "Crédito")

    const recorrente = panel(/Recorrente/)
    const total = screen.getByText("Total filtrado", { selector: "span" })
    expect(total.nextSibling).toHaveTextContent("R$ 2.466,80")
    expect(heading().nextSibling).toHaveTextContent("R$ 2.066,80")
    expect(within(recorrente).queryByRole("button", { name: /^Netflix/ })).not.toBeInTheDocument()
    expect(within(recorrente).getByRole("button", { name: /^Spotify/ })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Limpar" }))
    expect(screen.queryByText("Total filtrado", { selector: "span" })).not.toBeInTheDocument()
    expect(heading().nextSibling).toHaveTextContent("R$ 2.752,60")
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
