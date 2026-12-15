# 0019. Tema escuro com next-themes

- **Status:** Aceito
- **Data:** 2026-12-15
- **Substitui:** 0010 (só o item "Tema só claro")
- **Substituído por:** —

## Contexto

O [ADR 0010](0010-bibliotecas-do-web-app.md) fixou o web app só no tema claro. O protótipo mobile que o dev desenhou em dezembro/26 traz um modo escuro completo (paleta própria, cores dos tipos de gasto validadas contra a superfície escura) e um switch de tema no cabeçalho. O app é usado à noite no celular, e o `next-themes` já está nas dependências (vem com o `sonner` do shadcn).

## Decisão

- **Claro e escuro**, com os tokens do protótipo em `:root` (claro) e `.dark` (escuro) em `web/src/index.css`, mapeados para as variáveis do shadcn. Os `dark:` dos componentes do shadcn passam a valer.
- **`next-themes`** aplica a classe `dark` no `<html>` antes da pintura (sem flash), com `defaultTheme="system"` e a escolha salva em `localStorage` (`bk-theme`).
- **Switch no cabeçalho** (`role="switch"`, "Modo escuro"); a `meta theme-color` acompanha o tema (`#FAF7FC` / `#141017`).

## Alternativas consideradas

- **Continuar só claro:** contraria o protótipo aprovado pelo dev.
- **Tema à mão (script próprio no `index.html`):** reimplementa o que o `next-themes` já faz, inclusive a pintura sem flash e o acompanhamento do sistema.

## Consequências

- Toda cor nova usa as variáveis do tema, nunca valor fixo, para funcionar nos dois modos.
- Os `dark:` dos componentes do shadcn agora valem; quando brigam com o visual do protótipo, a classe do componente sobrescreve com `dark:`.
