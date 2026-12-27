/**
 * Acompanhamento ("Em andamento"): onde está cada pessoa que já foi chamada
 * pela Recuperar vendas. Funções puras, testadas em pipeline.test.js.
 */

const PIPELINE_STAGES = [
  {
    key: 'talking',
    label: 'Em conversa',
    description: 'Mensagem enviada, esperando a resposta. Marque o resultado quando ela responder.',
  },
  {
    key: 'scheduled',
    label: 'Agendou',
    description: 'Marcou horário. Quando a venda for lançada, ela passa para "Comprou" sozinha.',
  },
  {
    key: 'purchased',
    label: 'Comprou',
    description: 'Teve venda depois do contato. Conta no "R$ recuperado" quando a venda sai em até 7 dias.',
  },
  {
    key: 'no_answer',
    label: 'Não respondeu',
    description: 'Volta para a lista "Para chamar" em 3 dias. Na 3ª vez sem resposta, sai da lista.',
  },
  {
    key: 'snoozed',
    label: 'Adiado',
    description: 'Volta para a lista "Para chamar" na data escolhida.',
  },
  {
    key: 'lost',
    label: 'Não quer',
    description: 'Fica fora da lista por 90 dias.',
  },
];

const STAGE_KEYS = PIPELINE_STAGES.map((s) => s.key);

/** Quanto tempo as etapas encerradas continuam visíveis no acompanhamento. */
const CLOSED_VISIBLE_DAYS = 60;

/**
 * Etapa de uma ação. `sale` é a primeira venda da pessoa depois do contato (ou null).
 * Devolve null quando a ação não deve aparecer no acompanhamento.
 */
function classifyPipelineStage(action, sale = null) {
  if (!action || !action.contactedAt) return null;
  if (sale || action.outcome === 'won') return 'purchased';
  if (action.status === 'dismissed') return 'lost';
  if (action.status === 'done') return action.outcome === 'scheduled' ? 'scheduled' : null;
  if (action.status === 'snoozed') return action.outcome === 'no_answer' ? 'no_answer' : 'snoozed';
  if (action.status === 'pending') return action.outcome === 'scheduled' ? 'scheduled' : 'talking';
  return null;
}

/**
 * Agrupa as ações por etapa (uma linha por pessoa: a ação mais recente).
 * @param {Array} actions ações com contactedAt, já ordenadas da mais recente para a mais antiga
 * @param {Map<string, {createdAt: Date, value: number}>} firstSaleAfter clientId → venda após o contato
 */
function buildPipeline(actions, firstSaleAfter = new Map(), { now = new Date(), triggerLabel = (t) => t } = {}) {
  const seen = new Set();
  const byStage = new Map(STAGE_KEYS.map((k) => [k, []]));

  for (const action of actions) {
    const clientId = String(action.clientId);
    if (seen.has(clientId)) continue;
    seen.add(clientId);

    const sale = firstSaleAfter.get(`${clientId}:${String(action._id)}`) || null;
    const stage = classifyPipelineStage(action, sale);
    if (!stage) continue;

    const snoozedUntil = action.snoozedUntil ? new Date(action.snoozedUntil) : null;
    byStage.get(stage).push({
      actionId: String(action._id),
      clientId,
      name: action.clientName || 'Cliente',
      phone: action.phone || '',
      trigger: action.type,
      triggerLabel: triggerLabel(action.type),
      detail: action.reason || '',
      stage,
      contactedAt: action.contactedAt,
      updatedAt: action.updatedAt || action.contactedAt,
      contactCount: action.contactCount || 0,
      noAnswerCount: action.noAnswerCount || 0,
      snoozedUntil,
      // "Não respondeu"/"Adiado" cujo prazo já passou: já voltou para "Para chamar".
      backInList: Boolean(snoozedUntil && snoozedUntil <= now),
      outcomeReason: action.outcomeReason || '',
      expectedValue: action.expectedValue || 0,
      saleValue: sale ? sale.value : action.realizedRevenue || 0,
      saleAt: sale ? sale.createdAt : action.completedAt || null,
    });
  }

  return PIPELINE_STAGES.map((s) => {
    const items = byStage.get(s.key);
    return {
      ...s,
      count: items.length,
      value: items.reduce((sum, i) => sum + (s.key === 'purchased' ? i.saleValue : i.expectedValue), 0),
      items,
    };
  });
}

module.exports = {
  PIPELINE_STAGES,
  STAGE_KEYS,
  CLOSED_VISIBLE_DAYS,
  classifyPipelineStage,
  buildPipeline,
};
