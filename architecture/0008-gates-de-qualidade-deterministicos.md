# 0008. Gates de qualidade determinísticos no lugar da revisão linha a linha

- **Status:** Aceito
- **Data:** 2026-12-04
- **Substitui:** —
- **Substituído por:** —

## Contexto

O código é escrito por agentes num volume que o dev não consegue ler linha a linha. Robert C. Martin descreve o mesmo problema e a resposta dele: não ler o código dos agentes, e sim prendê-los a restrições determinísticas (testes, complexidade, cobertura, mutação, estrutura de dependências e tamanho de módulo) que eles precisam passar. Ele publicou as ferramentas que usa (`unclebob/crapper`, `unclebob/mutator`, `unclebob/dryer`), que cobrem TypeScript e Rust e rodam só no que mudou (`--changed`).

## Decisão

Toda mudança passa por estes gates, rodados pelo `/rl:review` (que corrige em loop até passar) e, depois, no CI:

| Gate | Ferramenta | Reprova | Avisa |
|---|---|---|---|
| Testes | `cargo test`, `npm test` | qualquer falha | — |
| Cobertura das linhas alteradas | `cargo llvm-cov` / Vitest coverage + `diff-cover` | < 90% | < 100%, ou cobertura total abaixo da `main` |
| CRAP por função alterada | `crapper --changed` | > 12 | > 6 |
| Mutação nas funções alteradas | `mutator --changed` | qualquer mutante sobrevivente (exit 3) | — |
| Duplicação | `dryer --changed` | — | similaridade ≥ 0,82 |
| Tipos e lint | `cargo clippy -D warnings`, `tsc --noEmit` | qualquer erro | — |

CRAP = CC² × (1 − cobertura)³ + CC, por função. As ferramentas do Uncle Bob ficam fora do repo (clonadas em `~/code/tools/`), e as métricas em `.metrics/`, que é ignorada pelo git.

Regras do loop: nunca apagar teste, assertiva ou `.skip` para passar; mutante "equivalente" (que não muda o comportamento) só é aceito com justificativa escrita e OK do dev.

## Alternativas consideradas

- **Revisão manual de todo PR:** não escala com o volume dos agentes, e é a etapa que mais atrasa.
- **Ferramentas nativas por linguagem (Stryker, cargo-mutants, cargo-llvm-cov):** mais maduras, mas cada linguagem com comando e formato próprios. Ficam como plano B se as do Uncle Bob falharem no projeto.
- **Teto de CRAP 30 (faixa "crappy" do Uncle Bob):** frouxo demais para código de agente. **Teto 6:** o mais duro que ele relatou usar, mas trava refactors legítimos.

## Consequências

- Dá para confiar no código sem ler, desde que os testes testem a coisa certa. Mutação mede a força do teste, mas não acha requisito que ninguém escreveu. Por isso o `/rl:review` também confere a entrega contra o plano, e as regras de domínio têm testes de aceite.
- Métrica estrutural não pega falha de segurança. Auth, MCP e o import de dados merecem leitura humana.
- As ferramentas do Uncle Bob são novas (2026) e podem mudar de interface. Fixe o commit usado no `AGENTS.md` quando os gates forem instalados.
