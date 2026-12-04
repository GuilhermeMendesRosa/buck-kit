# 0002. Web app PWA com React, TypeScript e Vite, hospedado na Vercel

- **Status:** Aceito
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O uso principal é lançar um gasto em segundos no celular e conferir o mês no Mac. O app precisa rodar bem no navegador e ser instalável na tela inicial, sem App Store. O código será escrito quase todo por agentes, então a stack precisa ser uma em que eles erram pouco.

## Decisão

- Web app em **React + TypeScript (strict) + Vite**, como SPA, na pasta `web/`.
- **PWA** com `vite-plugin-pwa`: manifest, ícones e service worker para abrir rápido e instalar no celular.
- Hospedagem na **Vercel**, com deploy a cada push na `main`.
- A Vercel faz **rewrite de `/api/*` e `/mcp` para a VPS** ([0003](0003-backend-rust-com-sqlite-na-vps.md)), para o navegador ver uma origem só: sem CORS e com cookie de sessão first-party.
- Testes com **Vitest + Testing Library**; npm como gerenciador de pacotes (mesmo do cine-kit).

Roteador, gerenciamento de estado e formulários ficam para o ADR do primeiro card que precisar deles.

## Alternativas consideradas

- **Next.js:** o servidor do Next ficaria quase ocioso, porque a lógica mora no Rust. É mais peso sem ganho.
- **SvelteKit:** bundle menor, mas ecossistema de componentes menor, e os agentes erram mais.
- **App nativo (SwiftUI):** exigiria Xcode e App Store/TestFlight para o iPhone.

## Consequências

- Um único código para celular e Mac.
- A PWA não acessa recursos nativos do iOS como widgets, e as notificações push são limitadas.
- O rewrite da Vercel acrescenta um salto de rede entre o navegador e a VPS. Para um app de uma pessoa, isso é aceitável.
