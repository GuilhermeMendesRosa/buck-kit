import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

/** Pede a API key (ADR 0014). Aparece sem key salva ou depois de um 401. */
export function ApiKeyForm({ onSave }: { onSave: (key: string) => void }) {
  const [key, setKey] = useState("")
  const trimmed = key.trim()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (trimmed) onSave(trimmed)
  }

  return (
    <main className="flex min-h-svh items-center justify-center px-5">
      <Card className="w-full max-w-sm p-6 ring-border">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="font-display text-lg font-bold text-primary">buck-kit</div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="api-key">API key</Label>
            <Input
              id="api-key"
              type="password"
              autoComplete="current-password"
              className="h-10"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </div>
          <Button type="submit" size="lg" disabled={!trimmed}>
            Entrar
          </Button>
        </form>
      </Card>
    </main>
  )
}
