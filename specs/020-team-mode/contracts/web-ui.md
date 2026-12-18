# Contract: "ver raciocínio" com o evento `handoff` (delta)

Altera [017/web-ui.md](../../017-war-room-web/contracts/web-ui.md), seção "Ver raciocínio". O resto da tela não muda.

## Nova linha da tabela

| Evento | Rótulo | Mostra |
|---|---|---|
| `handoff` | Passagem | o número da passagem, para quem foi (analista, planejador, executor ou "encerramento") e a instrução, em texto. Com `failure`: "o supervisor falhou (<tipo>)" no lugar da instrução, com o mesmo destaque de falha do `observation` com erro |

- `fim` aparece como "encerramento"; os papéis, pelo nome.
- A instrução é texto, como o `thought`: nada de Markdown nem HTML (o Markdown fica só na resposta, 019).
- A etapa (`node`) aparece como nos outros eventos: `team`.
- Um `handoff` fora do formato (sem `turn`, por exemplo) cai no evento desconhecido, como hoje; um `to` desconhecido aparece
  como veio.

## Schemas e testes

- `handoff` entra em `KNOWN` (`web/src/api/schemas.ts`): `{ type, node, turn: number, to: string, brief: string,
  failure?: string }`. `to` é texto livre na tela (tolerante, 017 R3).
- `present` (`TraceEvent.tsx`) ganha o caso; o `switch` sem `default` não compila sem ele.
- O teste de contrato (`contract.test.ts`) passa sozinho a cobrar `handoff` em `TRACE_TYPES` e no "raciocínio completo" da API
  falsa, que ganha dois `handoff` (um para um papel e um `fim`).
- Os testes que usavam `handoff` como exemplo de evento desconhecido passam a usar `votação`.
- Acessibilidade: os testes com axe do "ver raciocínio" cobrem o novo rótulo.
