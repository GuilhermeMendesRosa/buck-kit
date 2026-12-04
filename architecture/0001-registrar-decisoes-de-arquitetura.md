# 0001. Registrar decisões de arquitetura com ADRs

- **Status:** Aceito
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O buck-kit é desenvolvido de forma AI-first: quase todo o código será escrito por agentes, e o dev não revisa linha a linha (ver [0008](0008-gates-de-qualidade-deterministicos.md)). Agentes não carregam memória entre sessões, então o porquê de cada escolha precisa estar no repositório, num formato fácil de achar.

## Decisão

Toda decisão de arquitetura relevante vira um ADR em `architecture/`, um arquivo por decisão, numerado em sequência e seguindo `template.md`. O `AGENTS.md` manda o agente ler os ADRs aceitos antes de trabalhar e propor ADR novo em vez de decidir em silêncio. É o mesmo processo do cine-kit.

## Alternativas consideradas

- **Notion ou wiki externa:** fica fora do alcance dos agentes e desatualiza em relação ao código.
- **Um documento único de arquitetura:** cresce sem controle e perde o histórico.

## Consequências

- Decisões versionadas junto com o código.
- Agentes têm uma fonte de verdade explícita.
- Toda decisão estrutural precisa de ADR antes (ou junto) da implementação.
