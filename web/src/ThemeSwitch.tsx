import { Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"
import { useEffect } from "react"

import { cn } from "@/lib/utils"

const THEME_COLOR = { light: "#FAF7FC", dark: "#141017" }

/** Sol e lua com o botão deslizante do protótipo; a barra do navegador acompanha o tema. */
export function ThemeSwitch() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === "dark"

  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[dark ? "dark" : "light"])
  }, [dark])

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Modo escuro"
      onClick={() => setTheme(dark ? "light" : "dark")}
      className="relative mr-1.5 grid h-[34px] w-16 flex-none grid-cols-2 items-center justify-items-center rounded-full border border-border bg-surface-2 p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-[3px] left-[3px] size-[26px] rounded-full bg-card shadow-[0_1px_3px_rgb(0_0_0/.2)] transition-transform duration-300 ease-[cubic-bezier(.3,1.3,.5,1)]",
          dark && "translate-x-[30px]",
        )}
      />
      <Sun aria-hidden strokeWidth={2.2} className={cn("relative size-[15px] transition-colors", dark ? "text-muted-foreground" : "text-foreground")} />
      <Moon aria-hidden strokeWidth={2.2} className={cn("relative size-[15px] transition-colors", dark ? "text-foreground" : "text-muted-foreground")} />
    </button>
  )
}
