// Seed primário: o cenário Mercadinho (data-model.md "Seed"). 5 serviços com tier, 6 alertas
// (3 firing, 3 resolved), nenhum incidente e runbooks de checkout-api, payments e auth.
// Fica no código, e não em data/ (ignorada pelo git), e é validado com zod ao carregar
// (constituição III).
import { z } from "zod";
import { Alert, Incident, Runbook, Service } from "../domain/schemas.ts";
import { Dataset } from "./dataset.ts";

const Seed = Dataset.extend({
  services: z.array(Service).length(5),
  alerts: z.array(Alert).length(6),
  incidents: z.array(Incident).length(0),
  runbooks: z.array(Runbook).length(3),
});

const CHECKOUT_RUNBOOK = `Runbook: checkout-api

Sintomas típicos
- Latência p95 acima de 2s no fechamento do pedido.
- Pods reiniciando em loop (CrashLoopBackOff) depois de um deploy.

Primeiras verificações
1. Houve deploy do checkout-api na última hora? Compare a versão em produção com a anterior.
2. Veja os alertas do payments: lentidão no gateway de pagamento aparece aqui como latência.
3. Confira CPU, memória e conexões abertas com o banco de pedidos.

Mitigação
- Deploy recente: faça rollback para a versão anterior.
- Pods em loop: confira os limites de memória e as variáveis do último deploy; se o erro for de
  configuração, reverta a configuração.
- Pico de tráfego sem deploy: aumente as réplicas e ative a fila de pedidos.

Quando escalar
- Mais de 15 minutos com latência p95 acima de 2s, ou queda de conversão no checkout:
  acione o time de Pagamentos e Checkout e abra incidente critical.`;

const PAYMENTS_RUNBOOK = `Runbook: payments

Sintomas típicos
- Taxa de erro 5xx acima de 5% nas autorizações.
- Timeouts na chamada ao gateway de pagamento.

Primeiras verificações
1. Veja a página de status do gateway de pagamento: a falha pode ser do provedor.
2. Separe os erros por bandeira e por método (cartão, Pix): erro concentrado num método aponta o
   provedor daquele método.
3. Confira se o certificado e as credenciais do gateway não expiraram.

Mitigação
- Falha do provedor: ative o gateway secundário (failover) e avise o atendimento.
- Credencial ou certificado expirado: renove e reinicie o serviço.
- Erro introduzido por deploy: faça rollback.

Quando escalar
- Erro acima de 5% por mais de 10 minutos, ou qualquer suspeita de cobrança duplicada:
  acione o time de Pagamentos e o financeiro; abra incidente critical.`;

const AUTH_RUNBOOK = `Runbook: auth

Sintomas típicos
- Falhas de login acima do normal.
- Usuários deslogados de repente ou erro ao renovar o token.

Primeiras verificações
1. Separe as falhas por motivo: senha inválida em massa sugere ataque de credenciais; erro 5xx
   sugere problema no serviço.
2. Confira se a chave de assinatura dos tokens foi trocada ou expirou.
3. Veja a latência do banco de usuários e do cache de sessões.

Mitigação
- Ataque de credenciais: ative o rate limit por IP e o captcha no login.
- Chave de assinatura trocada sem propagação: restaure a chave anterior até todos os serviços
  receberem a nova.
- Cache de sessões fora: reinicie o cache; os usuários vão precisar entrar de novo.

Quando escalar
- Falha de login acima de 20% por mais de 10 minutos, ou suspeita de vazamento:
  acione o time de Segurança; abra incidente high (critical se houver vazamento).`;

export const SEED: Readonly<Dataset> = Object.freeze(
  Seed.parse({
    services: [
      { name: "checkout-api", tier: "critical" },
      { name: "payments", tier: "critical" },
      { name: "auth", tier: "high" },
      { name: "search", tier: "standard" },
      { name: "notifications", tier: "standard" },
    ],
    alerts: [
      {
        id: "ALT-001",
        service: "checkout-api",
        title: "Latência p95 acima de 2s",
        severity: "critical",
        status: "firing",
        firedAt: "2026-11-25T08:00:00.000Z",
      },
      {
        id: "ALT-002",
        service: "payments",
        title: "Taxa de erro 5xx acima de 5%",
        severity: "high",
        status: "firing",
        firedAt: "2026-11-25T08:05:00.000Z",
      },
      {
        id: "ALT-003",
        service: "auth",
        title: "Falhas de login acima do normal",
        severity: "medium",
        status: "firing",
        firedAt: "2026-11-25T08:10:00.000Z",
      },
      {
        id: "ALT-004",
        service: "search",
        title: "Uso de CPU acima de 90%",
        severity: "low",
        status: "resolved",
        firedAt: "2026-11-25T06:00:00.000Z",
      },
      {
        id: "ALT-005",
        service: "notifications",
        title: "Fila de envio acumulada",
        severity: "medium",
        status: "resolved",
        firedAt: "2026-11-25T06:30:00.000Z",
      },
      {
        id: "ALT-006",
        service: "checkout-api",
        title: "Pod reiniciando em loop",
        severity: "high",
        status: "resolved",
        firedAt: "2026-11-25T07:00:00.000Z",
      },
    ],
    incidents: [],
    runbooks: [
      { service: "checkout-api", content: CHECKOUT_RUNBOOK },
      { service: "payments", content: PAYMENTS_RUNBOOK },
      { service: "auth", content: AUTH_RUNBOOK },
    ],
  }),
);

/** Cópia nova do seed, pronta para virar o estado de um store. */
export function seedDataset(): Dataset {
  return structuredClone({
    services: SEED.services,
    alerts: SEED.alerts,
    incidents: SEED.incidents,
    runbooks: SEED.runbooks,
  });
}
