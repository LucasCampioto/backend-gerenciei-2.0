/**
 * Motor único de "quem chamar": usado pela página Recuperar vendas (tudo,
 * por categoria) e pela fila do "Hoje fechar" (as mais importantes).
 */
const mongoose = require('mongoose');
const Client = require('../../models/Client');
const ClientActivity = require('../../models/ClientActivity');
const Sale = require('../../models/Sale');
const Procedure = require('../../models/Procedure');
const Simulation = require('../../models/Simulation');
const CalendarNoShow = require('../../models/CalendarNoShow');
const CampaignLead = require('../../models/CampaignLead');
const Campaign = require('../../models/Campaign');
const CommercialAction = require('../../models/CommercialAction');
const { CATEGORIES, TRIGGERS, TRIGGER_KEYS, triggerMeta } = require('./catalog');
const { buildPipeline, CLOSED_VISIBLE_DAYS } = require('./pipeline');
const { computeRecoveryCandidates, RULES } = require('./triggers');
const { estimateExpectedValue, loadTicketSignals } = require('./value');
const { templateMessage } = require('./messages');

const DAY_MS = 24 * 60 * 60 * 1000;
const NOT_INTERESTED_HIDE_DAYS = 90;
const SCHEDULED_HIDE_DAYS = 14;
const NO_ANSWER_SNOOZE_DAYS = 3;
const NO_ANSWER_MAX = 3;

function toObjectId(id) {
  return id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(String(id));
}

function httpError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

async function loadActivities(userObjectId) {
  const rows = await ClientActivity.aggregate([
    { $match: { userId: userObjectId } },
    {
      $group: {
        _id: '$clientId',
        lastActivityAt: { $max: '$createdAt' },
        types: { $push: { type: '$type', createdAt: '$createdAt' } },
      },
    },
  ]);
  return new Map(
    rows
      .filter((row) => row._id)
      .map((row) => [row._id.toString(), { lastActivityAt: row.lastActivityAt, types: row.types || [] }])
  );
}

async function loadCampaignLeads(userObjectId, since) {
  const leads = await CampaignLead.find({ userId: userObjectId, createdAt: { $gte: since } })
    .select('clientId campaignId createdAt')
    .lean();
  if (!leads.length) return [];
  const campaigns = await Campaign.find({
    _id: { $in: [...new Set(leads.map((l) => String(l.campaignId)))] },
  })
    .select('title leadMagnetType')
    .lean();
  const byId = new Map(campaigns.map((c) => [String(c._id), c]));
  return leads.map((lead) => {
    const campaign = byId.get(String(lead.campaignId));
    return {
      clientId: lead.clientId,
      createdAt: lead.createdAt,
      campaignTitle: campaign?.title || '',
      leadMagnetType: campaign?.leadMagnetType || null,
    };
  });
}

/** Carrega tudo o que as regras precisam, uma vez só. */
async function loadRecoveryData(userId, now = Date.now()) {
  const userObjectId = toObjectId(userId);
  const [clients, sales, procedures, activities, simulations, noShows, campaignLeads] = await Promise.all([
    Client.find({ userId: userObjectId })
      .select('name phone category pipelineStage nextFollowUpAt lostReason whatsappOptOut birthDate createdAt')
      .lean(),
    Sale.find({ userId: userObjectId, clientId: { $exists: true, $ne: null }, isDemo: { $ne: true } })
      .select('clientId items createdAt netValue')
      .sort({ createdAt: -1 })
      .lean(),
    Procedure.find({ userId: userObjectId })
      .select('_id name returnAfterDays compatibleWith category value')
      .lean(),
    loadActivities(userObjectId),
    Simulation.find({
      userId: userObjectId,
      saleCompleted: { $ne: true },
      date: { $gte: new Date(now - RULES.simulationMaxDays * DAY_MS) },
    })
      .select('clientId procedure procedureId date saleCompleted')
      .lean(),
    CalendarNoShow.find({
      userId: userObjectId,
      clientId: { $ne: null },
      eventStart: { $gte: new Date(now - RULES.noShowMaxDays * DAY_MS) },
    })
      .select('clientId eventStart eventTitle markedAt followUpStatus')
      .lean(),
    loadCampaignLeads(userObjectId, new Date(now - RULES.magnetLeadMaxDays * DAY_MS)),
  ]);
  return { clients, sales, procedures, activities, simulations, noShows, campaignLeads };
}

/**
 * Estado das ações por cliente: quem deve sumir da lista (não quer, adiado,
 * agendou) e quem já foi contatado.
 */
async function loadActionState(userObjectId, now = Date.now()) {
  const recent = new Date(now - NOT_INTERESTED_HIDE_DAYS * DAY_MS);
  const actions = await CommercialAction.find({
    userId: userObjectId,
    $or: [
      { status: { $in: ['pending', 'snoozed'] } },
      { status: { $in: ['done', 'dismissed'] }, completedAt: { $gte: recent } },
    ],
  })
    .select('clientId type status outcome snoozedUntil completedAt contactedAt contactCount')
    .sort({ updatedAt: -1 })
    .lean();

  const hidden = new Set();
  const byClient = new Map();
  for (const a of actions) {
    const id = String(a.clientId);
    const completed = a.completedAt ? new Date(a.completedAt).getTime() : 0;
    if (a.status === 'snoozed' && a.snoozedUntil && new Date(a.snoozedUntil).getTime() > now) hidden.add(id);
    if (a.status === 'dismissed' && a.outcome === 'lost') hidden.add(id);
    if (a.status === 'done' && completed > now - SCHEDULED_HIDE_DAYS * DAY_MS) hidden.add(id);
    if (!byClient.has(id)) byClient.set(id, []);
    byClient.get(id).push(a);
  }
  return { hidden, byClient };
}

/**
 * Lista achatada de candidatos (um por pessoa), já sem os bloqueados e com
 * valor esperado e estado de contato. Devolve também os dados carregados,
 * para quem precisar reaproveitá-los (ex.: fila do "Hoje fechar").
 */
async function buildRecoverySnapshot(userId, { now = Date.now() } = {}) {
  const userObjectId = toObjectId(userId);
  const [data, state] = await Promise.all([
    loadRecoveryData(userId, now),
    loadActionState(userObjectId, now),
  ]);
  const candidates = computeRecoveryCandidates(data, { now }).filter((c) => !state.hidden.has(c.clientId));

  const { clientTicketMap, clinicAvg } = await loadTicketSignals(
    userObjectId,
    candidates.map((c) => c.clientId)
  );

  const items = candidates.map((c) => {
    const ticket = estimateExpectedValue({ clientTicket: clientTicketMap.get(c.clientId), clinicAvg });
    const useProcedure = c.procedureValue > 0
      && ['due_return', 'homecare_refill', 'simulation_open', 'next_procedure'].includes(c.trigger);
    const actions = state.byClient.get(c.clientId) || [];
    const sameTrigger = actions.find((a) => a.type === c.trigger && ['pending', 'snoozed'].includes(a.status));
    const contacted = actions
      .map((a) => a.contactedAt)
      .filter(Boolean)
      .sort((a, b) => new Date(b) - new Date(a))[0] || null;
    return {
      ...c,
      expectedValue: useProcedure ? Math.round(c.procedureValue) : ticket.value,
      expectedValueReason: useProcedure
        ? `Valor de tabela de ${c.procedureName}.`
        : ticket.reason,
      actionId: sameTrigger ? String(sameTrigger._id) : null,
      contactedAt: contacted,
      hasPhone: String(c.phone || '').replace(/\D/g, '').length >= 10,
    };
  });
  return { items, data };
}

async function buildRecoveryItems(userId, opts = {}) {
  const { items } = await buildRecoverySnapshot(userId, opts);
  return items;
}

function publicTrigger(key) {
  const meta = TRIGGERS[key];
  return { key, label: meta.label, actionLabel: meta.actionLabel, howTo: meta.howTo };
}

/**
 * Quadro completo por categoria → gatilho → pessoas.
 * `limit` = quantas pessoas por gatilho; `trigger` + `offset` = "ver mais".
 */
async function buildRecoveryBoard(userId, { limit = 100, trigger = null, offset = 0, now = Date.now() } = {}) {
  const items = await buildRecoveryItems(userId, { now });

  const byTrigger = new Map();
  for (const item of items) {
    if (!byTrigger.has(item.trigger)) byTrigger.set(item.trigger, []);
    byTrigger.get(item.trigger).push(item);
  }

  const categories = CATEGORIES.map((cat) => {
    const triggers = Object.keys(TRIGGERS)
      .filter((key) => TRIGGERS[key].category === cat.key)
      .map((key) => {
        const list = (byTrigger.get(key) || []).sort(
          (a, b) => b.priority - a.priority || (b.expectedValue || 0) - (a.expectedValue || 0)
        );
        const start = trigger === key ? offset : 0;
        return {
          ...publicTrigger(key),
          count: list.length,
          expectedValue: list.reduce((sum, i) => sum + (i.expectedValue || 0), 0),
          items: list.slice(start, start + limit),
        };
      })
      .filter((t) => t.count > 0);
    return {
      ...cat,
      count: triggers.reduce((s, t) => s + t.count, 0),
      expectedValue: triggers.reduce((s, t) => s + t.expectedValue, 0),
      triggers,
    };
  }).filter((c) => c.count > 0);

  return {
    totals: {
      people: items.length,
      expectedValue: items.reduce((sum, i) => sum + (i.expectedValue || 0), 0),
    },
    categories,
  };
}

/* ---------------- ações do painel ---------------- */

async function findOrCreateAction(userId, client, trigger, context = {}) {
  const userObjectId = toObjectId(userId);
  let action = await CommercialAction.findOne({
    userId: userObjectId,
    clientId: client._id,
    type: trigger,
    status: { $in: ['pending', 'snoozed'] },
  });
  if (!action) {
    const meta = triggerMeta(trigger);
    action = new CommercialAction({
      userId: userObjectId,
      clientId: client._id,
      clientName: client.name || '',
      phone: client.phone || '',
      source: 'rule',
      type: trigger,
      status: 'pending',
      priority: meta.priority,
      reason: context.detail || '',
      suggestedAction: meta.actionLabel,
      href: `/jornada?clientId=${client._id}`,
    });
  }
  return action;
}

/** Ação já existente (qualquer status) quando o front informa o id; senão, a aberta ou uma nova. */
async function resolveAction(userId, client, trigger, actionId, context = {}) {
  if (actionId && mongoose.Types.ObjectId.isValid(actionId)) {
    const existing = await CommercialAction.findOne({
      _id: actionId,
      userId: toObjectId(userId),
      clientId: client._id,
    });
    if (existing) return existing;
  }
  return findOrCreateAction(userId, client, trigger, context);
}

async function loadClient(userId, clientId) {
  if (!mongoose.Types.ObjectId.isValid(clientId)) throw httpError(400, 'Cliente inválido');
  const client = await Client.findOne({ _id: clientId, userId: toObjectId(userId) });
  if (!client) throw httpError(404, 'Cliente não encontrado');
  return client;
}

function assertTrigger(trigger) {
  if (!triggerMeta(trigger)) throw httpError(400, 'Gatilho inválido');
}

/**
 * Gera UMA mensagem para uma pessoa (chamado ao abrir o painel).
 * Tenta a IA; se falhar ou demorar, devolve o modelo do gatilho na hora.
 */
async function generateRecoveryMessage(userId, clientId, { trigger, detail = '', procedureName = '', variant = 0 } = {}) {
  assertTrigger(trigger);
  const client = await loadClient(userId, clientId);
  const target = {
    clientId: String(client._id),
    name: client.name,
    trigger,
    procedureName,
  };
  const howTo = TRIGGERS[trigger].howTo;
  const fallback = () => ({ message: templateMessage(target, { variant }), source: 'template', howTo });

  const agno = require('../agno.client');
  if (!agno.isAgnoEnabled()) return fallback();

  try {
    const recent = await ClientActivity.find({
      userId: toObjectId(userId),
      clientId: client._id,
      type: { $in: ['form_response', 'objection', 'note', 'contact'] },
      content: { $nin: [null, ''] },
    })
      .sort({ createdAt: -1 })
      .limit(3)
      .select('type content createdAt')
      .lean();

    const q = client.qualification || {};
    const res = await agno.generateRecoveryMessage({
      userId: String(userId),
      target: {
        clientId: String(client._id),
        name: client.name,
        trigger,
        triggerLabel: TRIGGERS[trigger].label,
        detail,
        procedureName,
        howTo: TRIGGERS[trigger].howTo,
        qualification: {
          goal: q.goal || '',
          pain: q.pain || '',
          procedureInterest: q.procedureInterest || [],
        },
        recentActivities: recent.map((a) => ({ type: a.type, snippet: String(a.content).slice(0, 220) })),
        variant,
      },
    });
    const message = String(res?.data?.whatsappMessage || '').trim();
    if (!message || res?.source === 'heuristic') return fallback();
    return { message, source: 'ai', howTo };
  } catch (err) {
    console.warn('[recovery] mensagem via IA falhou, usando modelo:', err.message);
    return fallback();
  }
}

/** "Enviar" do painel: registra contato, touchpoint e a ação da pessoa. */
async function markRecoverySent(
  userId,
  tenantFields,
  clientId,
  { trigger, message = '', detail = '', expectedValue = 0, actionId = null } = {}
) {
  assertTrigger(trigger);
  const client = await loadClient(userId, clientId);
  const { logActivity } = require('../clientActivity.service');
  const { recordRecoveryTouchpoint } = require('../platformAttribution.service');

  const action = await resolveAction(userId, client, trigger, actionId, { detail });
  action.contactedAt = new Date();
  if (expectedValue > 0 && !action.expectedValue) action.expectedValue = expectedValue;
  action.contactCount = (action.contactCount || 0) + 1;
  action.outcome = 'contacted';
  if (message) action.suggestedMessage = message.slice(0, 2000);
  // Mandou mensagem de novo: volta para "Em conversa", seja qual for a etapa.
  action.status = 'pending';
  action.snoozedUntil = null;
  action.completedAt = null;
  action.outcomeReason = '';
  await action.save();

  await logActivity({
    userId,
    clientId: client._id,
    clientName: client.name,
    type: 'contact',
    content: `WhatsApp (${TRIGGERS[trigger].label}): ${message}`.slice(0, 1000),
  });

  try {
    await recordRecoveryTouchpoint(userId, tenantFields, client._id, {
      trigger,
      commercialActionId: action._id,
    });
  } catch (err) {
    console.warn('[recovery] touchpoint não gravado:', err.message);
  }

  return { actionId: String(action._id), contactedAt: action.contactedAt };
}

/**
 * Resultado do contato:
 * - scheduled: agendou → concluída (some por 14 dias; a venda fecha o ciclo).
 * - no_answer: adia 3 dias; na 3ª vez sem resposta, descarta.
 * - not_interested: descarta com motivo (some por 90 dias).
 * - snooze: adia até a data escolhida.
 */
async function recordRecoveryOutcome(
  userId,
  clientId,
  { trigger, outcome, until = null, reason = '', actionId = null, expectedValue = 0 } = {}
) {
  assertTrigger(trigger);
  const client = await loadClient(userId, clientId);
  const action = await resolveAction(userId, client, trigger, actionId);
  const now = new Date();
  // "Já falei com ela": registrar o resultado também conta como contato,
  // para a pessoa aparecer no acompanhamento.
  if (!action.contactedAt) action.contactedAt = now;
  if (expectedValue > 0 && !action.expectedValue) action.expectedValue = expectedValue;

  switch (outcome) {
    case 'reopen':
      action.status = 'pending';
      action.outcome = 'contacted';
      action.snoozedUntil = null;
      action.completedAt = null;
      action.outcomeReason = '';
      break;
    case 'scheduled':
      action.status = 'done';
      action.outcome = 'scheduled';
      action.snoozedUntil = null;
      action.outcomeReason = '';
      action.completedAt = now;
      break;
    case 'no_answer': {
      action.noAnswerCount = (action.noAnswerCount || 0) + 1;
      action.outcome = 'no_answer';
      if (action.noAnswerCount >= NO_ANSWER_MAX) {
        action.status = 'dismissed';
        action.outcome = 'lost';
        action.outcomeReason = `Sem resposta após ${NO_ANSWER_MAX} tentativas`;
        action.completedAt = now;
      } else {
        action.status = 'snoozed';
        action.snoozedUntil = new Date(now.getTime() + NO_ANSWER_SNOOZE_DAYS * DAY_MS);
      }
      break;
    }
    case 'not_interested':
      action.status = 'dismissed';
      action.outcome = 'lost';
      action.outcomeReason = String(reason || '').slice(0, 300);
      action.completedAt = now;
      break;
    case 'snooze': {
      const date = until ? new Date(until) : null;
      if (!date || Number.isNaN(date.getTime()) || date <= now) throw httpError(400, 'Data inválida para adiar');
      action.status = 'snoozed';
      action.outcome = 'contacted';
      action.snoozedUntil = date;
      break;
    }
    default:
      throw httpError(400, 'Resultado inválido');
  }
  await action.save();

  const { logActivity } = require('../clientActivity.service');
  const labels = {
    reopen: 'Voltou para Em conversa',
    scheduled: 'Agendou',
    no_answer: 'Não respondeu',
    not_interested: `Não quer${reason ? ` (${reason})` : ''}`,
    snooze: `Adiado até ${action.snoozedUntil ? action.snoozedUntil.toLocaleDateString('pt-BR') : ''}`,
  };
  await logActivity({
    userId,
    clientId: client._id,
    clientName: client.name,
    type: 'action_outcome',
    content: `${TRIGGERS[trigger].label}: ${labels[outcome]}`,
  });

  return {
    actionId: String(action._id),
    status: action.status,
    outcome: action.outcome,
    snoozedUntil: action.snoozedUntil,
    noAnswerCount: action.noAnswerCount || 0,
  };
}

/**
 * Acompanhamento: quem já foi chamada e em que etapa está
 * (Em conversa, Agendou, Comprou, Não respondeu, Adiado, Não quer).
 */
async function buildRecoveryPipeline(userId, { now = new Date() } = {}) {
  const userObjectId = toObjectId(userId);
  const since = new Date(now.getTime() - CLOSED_VISIBLE_DAYS * DAY_MS);
  const actions = await CommercialAction.find({
    userId: userObjectId,
    type: { $in: TRIGGER_KEYS },
    contactedAt: { $ne: null },
    $or: [{ status: { $in: ['pending', 'snoozed'] } }, { updatedAt: { $gte: since } }],
  })
    .sort({ updatedAt: -1 })
    .limit(1000)
    .lean();

  // Primeira venda de cada pessoa depois do contato (vira "Comprou").
  const firstSaleAfter = new Map();
  if (actions.length) {
    const clientIds = [...new Set(actions.map((a) => String(a.clientId)))].map(toObjectId);
    const minContact = actions.reduce((min, a) => (a.contactedAt < min ? a.contactedAt : min), now);
    const sales = await Sale.find({
      userId: userObjectId,
      clientId: { $in: clientIds },
      createdAt: { $gte: minContact },
      isDemo: { $ne: true },
    })
      .select('clientId netValue createdAt')
      .sort({ createdAt: 1 })
      .lean();
    for (const action of actions) {
      const sale = sales.find(
        (s) => String(s.clientId) === String(action.clientId) && s.createdAt >= action.contactedAt
      );
      if (sale) {
        firstSaleAfter.set(`${action.clientId}:${action._id}`, {
          createdAt: sale.createdAt,
          value: sale.netValue || 0,
        });
      }
    }
  }

  const stages = buildPipeline(actions, firstSaleAfter, {
    now,
    triggerLabel: (t) => TRIGGERS[t]?.label || t,
  });
  return {
    stages,
    totals: {
      people: stages.reduce((sum, s) => sum + s.count, 0),
      open: stages.filter((s) => s.key === 'talking').reduce((sum, s) => sum + s.count, 0),
    },
  };
}

module.exports = {
  buildRecoveryPipeline,
  loadRecoveryData,
  buildRecoverySnapshot,
  buildRecoveryItems,
  buildRecoveryBoard,
  generateRecoveryMessage,
  markRecoverySent,
  recordRecoveryOutcome,
};
