# 0010. Bibliotecas do web app

- **Status:** Proposto
- **Data:** 2026-12-03
- **Substitui:** —
- **Substituído por:** 0019 (só o item Tema)

## Contexto

O [ADR 0002](0002-web-app-pwa-com-react-e-vite.md) deixou roteador, estado e formulários para o primeiro card que precisasse deles. O MVP (Balanço e Gastos mensais) tem uma tela só, com o mês escolhido num seletor, e diálogos simples de lançamento. O mockup aprovado define a identidade visual: paleta lavanda/roxa, tema só claro e duas fontes.

## Decisão

- **Sem roteador.** Uma tela só; o mês fica na query string (`?m=YYYY-MM`).
- **TanStack Query sobre openapi-fetch** para buscar e invalidar os dados da API. O cliente openapi-fetch recebe o `fetch` por parâmetro, o que deixa os testes usarem um stub sem MSW.
- **Inputs controlados** com os componentes do shadcn (Dialog, Input, Select, Tabs, Table, Card, Button, Label). Sem react-hook-form nem zod.
- **Sonner** (componente `sonner` do shadcn) para os toasts de erro.
- **Fontes por `@fontsource`**, empacotadas no build e sem Google Fonts em runtime: Bricolage Grotesque (variável) para títulos e números grandes, IBM Plex Sans para o corpo.
- **Tema só claro**, com as variáveis do shadcn em `web/src/index.css`. Sem dark mode. (Substituído pelo [ADR 0019](0019-tema-escuro.md): claro e escuro.)

## Alternativas consideradas

- **React Router / TanStack Router:** peso sem ganho para uma tela só.
- **react-hook-form + zod:** os formulários têm poucos campos e a validação de verdade está na API (422).
- **MSW nos testes:** mais uma dependência; o `fetch` injetável resolve.
- **Google Fonts por `<link>`:** depende de rede em runtime e vaza o acesso a terceiros.

## Consequências

- Quando houver segunda tela, entra um ADR de roteador.
- Validação no cliente é mínima; a mensagem de erro vem da API e aparece no toast.
