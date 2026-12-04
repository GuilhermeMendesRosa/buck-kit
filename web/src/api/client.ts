import createClient from "openapi-fetch"

import type { components, paths } from "./schema"

export type Schemas = components["schemas"]

/** Cliente da API. O `fetch` é injetável para os testes usarem um stub. */
export function createApi(fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
  return createClient<paths>({ baseUrl: window.location.origin, fetch: fetchImpl })
}

export type Api = ReturnType<typeof createApi>
