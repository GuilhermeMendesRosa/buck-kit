import createClient from "openapi-fetch"

import type { components, paths } from "./schema"

export type Schemas = components["schemas"]

const STORAGE_KEY = "buck-kit.apiKey"

/** Evento disparado quando a API responde 401: a key salva foi apagada. */
export const UNAUTHORIZED_EVENT = "buck-kit:unauthorized"

/** API key do usuário (ADR 0014), guardada no `localStorage`. */
export const apiKey = {
  get: () => localStorage.getItem(STORAGE_KEY),
  set: (key: string) => localStorage.setItem(STORAGE_KEY, key),
  clear: () => localStorage.removeItem(STORAGE_KEY),
}

/** Cliente da API. O `fetch` é injetável para os testes usarem um stub. */
export function createApi(fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
  const client = createClient<paths>({ baseUrl: window.location.origin, fetch: fetchImpl })
  client.use({
    onRequest({ request }) {
      const key = apiKey.get()
      if (key) request.headers.set("Authorization", `Bearer ${key}`)
      return request
    },
    onResponse({ response }) {
      if (response.status === 401) {
        apiKey.clear()
        window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
      }
      return response
    },
  })
  return client
}

export type Api = ReturnType<typeof createApi>
