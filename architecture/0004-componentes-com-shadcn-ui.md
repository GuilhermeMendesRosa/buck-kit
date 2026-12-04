# 0004. Componentes com shadcn/ui e Tailwind

- **Status:** Aceito
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O web app precisa de uma biblioteca de componentes acessível, boa no toque e fácil para agentes. O `/rl:mockup` monta a tela em HTML antes da implementação usando os componentes do próprio app, então quanto mais fácil for reproduzir a lib em HTML puro, mais fiel fica o mock. Comparação visual das opções: shadcn/ui, Mantine, HeroUI, daisyUI, Radix Themes e Chakra v3.

## Decisão

Usar **shadcn/ui** (Radix + Tailwind v4). Os componentes são copiados para `web/src/components/ui/` pelo CLI do shadcn e passam a ser código do repo. As cores e os raios saem de variáveis CSS no CSS global, que também alimentam os mocks.

## Alternativas consideradas

- **Mantine:** o kit mais completo em gráficos e datas, mas o mock em HTML só sai aproximado. É a segunda opção, se gráficos pesarem mais.
- **daisyUI:** o mock fica idêntico, mas não tem comportamento em JS (diálogos, combobox, acessibilidade).
- **HeroUI, Radix Themes, Chakra v3:** menos exemplos públicos, pouca personalização ou estilo gerado em runtime, o que piora o mock.

## Consequências

- O registry e o servidor MCP oficiais do shadcn deixam o agente adicionar componente sem escrevê-lo à mão.
- O código do componente é nosso: atualizar o shadcn é rodar o CLI de novo e conferir o diff.
- Os gráficos usam o componente Chart do shadcn (Recharts). Se não bastar, vale um ADR novo.
