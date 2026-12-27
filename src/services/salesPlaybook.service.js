const mongoose = require('mongoose');
const SalesPlaybookRun = require('../models/SalesPlaybookRun');
const CommercialAction = require('../models/CommercialAction');
const WhatsAppCampaign = require('../models/WhatsAppCampaign');
const Client = require('../models/Client');
const { buildWinningMonthsFacts } = require('./winningMonthsFacts.service');
const { buildFallbackPlaybook, inferPatternSignals } = require('../utils/winningMonthsFacts');
const {
  loadPlaybookOpsContext,
  enrichActionsForExecution,
  buildUniversalReplicableMethod,
  buildExampleWeekStrategy,
} = require('./salesPlaybookEnrichment.service');
const agno = require('./agno.client');
const { tenantCreateFields } = require('../utils/tenantScope');

function compactFactsForAgent(facts) {
  const combined = (facts.topProceduresCombined || []).slice(0, 12);
  const { highTicketProcedureNames, highTicketAnchors, volumeProcedureNames } = inferPatternSignals(
    facts.diff,
    facts.topMonths || [],
    combined
  );

  return {
    year: facts.year,
    rangeMode: facts.rangeMode,
    monthsAnalyzed: facts.monthsAnalyzed,
    ticketCuts: facts.ticketCuts,
    insufficientData: facts.insufficientData,
    topMonths: (facts.topMonths || []).map((m) => ({
      label: m.label,
      faturamentoLiquido: m.faturamentoLiquido,
      quantidadeVendas: m.quantidadeVendas,
      ticketMedio: m.ticketMedio,
      comissao: m.comissao,
      pctNewClients: m.pctNewClients,
      pctReturningClients: m.pctReturningClients,
      pctHighTicket: m.pctHighTicket,
      pctLowTicket: m.pctLowTicket,
      pctUpsellRevenue: m.pctUpsellRevenue,
      pctReactivationRevenue: m.pctReactivationRevenue,
      pctJourneyRevenue: m.pctJourneyRevenue,
      topProcedures: (m.procedures || []).slice(0, 5),
      leadSources: (m.leadSources || []).slice(0, 5),
      topEmployees: (m.topEmployees || []).slice(0, 3),
    })),
    displayTopMonths: (facts.displayTopMonths || facts.topMonths || [])
      .slice(0, 3)
      .map((m) => ({ label: m.label, key: m.key })),
    contrastMonths: (facts.contrastMonths || []).map((m) => ({
      label: m.label,
      faturamentoLiquido: m.faturamentoLiquido,
      quantidadeVendas: m.quantidadeVendas,
      ticketMedio: m.ticketMedio,
      pctNewClients: m.pctNewClients,
      pctReturningClients: m.pctReturningClients,
      pctHighTicket: m.pctHighTicket,
      pctUpsellRevenue: m.pctUpsellRevenue,
      pctReactivationRevenue: m.pctReactivationRevenue,
      topProcedures: (m.procedures || []).slice(0, 5),
    })),
    topProceduresCombined: combined,
    /** Âncoras de ticket alto (acima da mediana) — use em procedure_push / upsell */
    highTicketProcedures: (highTicketAnchors || []).slice(0, 5).map((p) => ({
      procedureName: p.procedureName,
      ticketMedio: p.ticketMedio,
      quantidade: p.quantidade,
      revenue: p.revenue,
    })),
    highTicketProcedureNames,
    /** Só para padrão de volume — NÃO usar em ações de ticket */
    volumeProcedureNames,
    contrastProceduresCombined: (facts.contrastProceduresCombined || []).slice(0, 8),
    diff: {
      topAvgRevenue: facts.diff?.topAvgRevenue,
      contrastAvgRevenue: facts.diff?.contrastAvgRevenue,
      drivers: (facts.diff?.drivers || []).slice(0, 8),
    },
  };
}

function normalizeActions(proposed = []) {
  return (proposed || []).slice(0, 8).map((a, idx) => ({
    localId: String(a.localId || `act-${idx + 1}`),
    type: [
      'reactivation_focus',
      'upsell_focus',
      'procedure_push',
      'lead_gen_focus',
      'journey_batch',
      'whatsapp_campaign_draft',
    ].includes(a.type)
      ? a.type
      : 'procedure_push',
    title: String(a.title || 'Ação sugerida').slice(0, 180),
    rationale: String(a.rationale || '').slice(0, 800),
    expectedImpact: String(a.expectedImpact || '').slice(0, 280),
    priority: Number.isFinite(Number(a.priority)) ? Number(a.priority) : 80 - idx * 5,
    payload: a.payload && typeof a.payload === 'object' ? a.payload : {},
    hrefHint: String(a.hrefHint || ''),
    howToExecute: Array.isArray(a.howToExecute)
      ? a.howToExecute.map((s) => String(s).slice(0, 240)).slice(0, 8)
      : [],
    suggestedMessage: String(a.suggestedMessage || '').slice(0, 800),
    targetsPreview: Array.isArray(a.targetsPreview) ? a.targetsPreview.slice(0, 15) : [],
    status: 'proposed',
    approvedAt: null,
    rejectedAt: null,
    executedRef: { kind: '', id: '', href: '', message: '' },
  }));
}

function formatRun(run) {
  if (!run) return null;
  const obj = typeof run.toObject === 'function' ? run.toObject() : run;
  return {
    id: String(obj._id),
    year: obj.year,
    status: obj.status,
    topMonths: obj.topMonths || [],
    displayTopMonths: obj.displayTopMonths || (obj.topMonths || []).slice(0, 3),
    contrastMonths: obj.contrastMonths || [],
    factsSnapshot: obj.factsSnapshot || {},
    playbook: obj.playbook || {},
    actions: obj.actions || [],
    agentRunId: obj.agentRunId || '',
    promptVersion: obj.promptVersion || '',
    source: obj.source || 'rule',
    generatedAt: obj.generatedAt || obj.createdAt,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

async function generateSalesPlaybook(userId, { year } = {}, req = null) {
  const targetYear = Number(year) || new Date().getFullYear();
  const facts = await buildWinningMonthsFacts(userId, { year: targetYear });
  const compact = compactFactsForAgent(facts);
  const ops = await loadPlaybookOpsContext(userId, facts);
  const { signals, highTicketProcedureNames } = inferPatternSignals(
    facts.diff,
    facts.topMonths || [],
    facts.topProceduresCombined || []
  );

  let playbook = buildFallbackPlaybook(facts);
  playbook.replicableMethod = buildUniversalReplicableMethod(
    signals,
    highTicketProcedureNames,
    ops
  );
  let source = 'heuristic';
  let agentRunId = '';
  let promptVersion = agno.PROMPT_VERSION || '';

  if (!facts.insufficientData && agno.isAgnoEnabled()) {
    try {
      const agnoResult = await agno.winningMonthsPlaybook({
        userId: String(userId),
        facts: {
          ...compact,
          operationalHints: {
            inactiveClientsCount: ops.inactiveClients.length,
            staleLeadsCount: ops.staleLeads.length,
            sampleInactiveNames: ops.inactiveClients.slice(0, 5).map((c) => c.name),
            topProcedureNames: ops.highTicketProcedureNames || ops.topProcedureNames,
            highTicketProcedureNames: ops.highTicketProcedureNames || ops.topProcedureNames,
            volumeProcedureNames: ops.volumeProcedureNames || [],
            signals: ops.signals,
          },
        },
      });
      if (agnoResult?.data?.headline || agnoResult?.data?.winningPatternSummary) {
        playbook = {
          headline: agnoResult.data.headline || playbook.headline,
          winningPatternSummary:
            agnoResult.data.winningPatternSummary || playbook.winningPatternSummary,
          whatGoodMonthsHad:
            agnoResult.data.whatGoodMonthsHad || playbook.whatGoodMonthsHad,
          whatWeakMonthsMissed:
            agnoResult.data.whatWeakMonthsMissed || playbook.whatWeakMonthsMissed,
          risksAndTraps: agnoResult.data.risksAndTraps || playbook.risksAndTraps,
          proposedActions:
            Array.isArray(agnoResult.data.proposedActions)
            && agnoResult.data.proposedActions.length
              ? agnoResult.data.proposedActions
              : playbook.proposedActions,
        };
        source = agnoResult.source === 'heuristic' ? 'heuristic' : 'agent';
        agentRunId = agnoResult.runId || agnoResult.agentRunId || '';
        promptVersion = agnoResult.promptVersion || promptVersion;
      }
    } catch (err) {
      console.warn('[salesPlaybook] agno fallback:', err.message);
    }
  }

  const enriched = enrichActionsForExecution(playbook.proposedActions || [], ops);
  const actions = normalizeActions(enriched);
  delete playbook.proposedActions;

  // Método e semana exemplo depois das ações — ordem dinâmica por sinais deste caso
  playbook.replicableMethod = buildUniversalReplicableMethod(
    ops.signals || signals,
    ops.highTicketProcedureNames || highTicketProcedureNames,
    ops,
    actions
  );
  playbook.exampleStrategy = buildExampleWeekStrategy({
    signals: ops.signals || signals,
    highTicketProcedureNames: ops.highTicketProcedureNames || highTicketProcedureNames,
    ops,
    actions,
  });

  await SalesPlaybookRun.updateMany(
    { userId, year: targetYear, status: 'ready' },
    { $set: { status: 'stale' } }
  );

  const createFields = req ? tenantCreateFields(req) : { userId };
  const run = await SalesPlaybookRun.create({
    ...createFields,
    userId,
    year: targetYear,
    status: 'ready',
    factsSnapshot: compact,
    topMonths: facts.displayTopMonths || (facts.topMonths || []).slice(0, 3),
    displayTopMonths: facts.displayTopMonths || (facts.topMonths || []).slice(0, 3),
    contrastMonths: facts.contrastMonths,
    playbook,
    actions,
    agentRunId,
    promptVersion,
    source,
    generatedAt: new Date(),
  });

  return formatRun(run);
}

async function getLatestSalesPlaybook(userId, { year } = {}) {
  const filter = { userId, status: 'ready' };
  if (year) filter.year = Number(year);
  const run = await SalesPlaybookRun.findOne(filter).sort({ generatedAt: -1 });
  return formatRun(run);
}

function todayKeySp() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function materializeAction(userId, action, req = null) {
  const payload = action.payload || {};
  const createFields = req ? tenantCreateFields(req) : { userId };

  if (action.type === 'whatsapp_campaign_draft' || action.type === 'reactivation_focus') {
    const dateKey = todayKeySp();
    const clientIds = (payload.clientIds || [])
      .map((id) => (mongoose.Types.ObjectId.isValid(id) ? id : null))
      .filter(Boolean);
    const variants = Array.isArray(payload.messageVariants) && payload.messageVariants.length >= 2
      ? payload.messageVariants.slice(0, 3).map((v, i) => ({
        id: v.id || `v${i + 1}`,
        label: v.label || `Variante ${i + 1}`,
        body: String(v.body || action.suggestedMessage || '').trim(),
      })).filter((v) => v.body)
      : [
        {
          id: 'v1',
          label: 'Principal',
          body: action.suggestedMessage
            || `Oi! Lembrei de você e queria retomar o contato. Posso te passar horários desta semana?`,
        },
        {
          id: 'v2',
          label: 'Alternativa',
          body: `Oi! Se ainda fizer sentido conversarmos, me responde que eu te encaixo na agenda sem compromisso.`,
        },
      ];

    while (variants.length < 2) {
      variants.push({
        id: `v${variants.length + 1}`,
        label: 'Extra',
        body: variants[0]?.body || 'Oi! Podemos retomar a conversa?',
      });
    }

    const doc = await WhatsAppCampaign.create({
      ...createFields,
      userId,
      dateKey,
      status: 'pending_approval',
      objective: payload.objective || 'reactivate',
      title: String(payload.title || action.title || 'Campanha do playbook').slice(0, 120),
      reason: String(payload.reason || action.rationale || '').slice(0, 800),
      audienceSummary: String(
        payload.audienceSummary
        || `${clientIds.length} contato(s) do playbook de vendas`
      ).slice(0, 240),
      audienceRule: payload.audienceRule || { source: 'sales_playbook' },
      clientIds,
      messageVariants: variants,
      selectedVariantId: variants[0].id,
      suggestedSendAt: null,
      agentRunId: '',
      source: 'agent',
    });
    return {
      kind: 'whatsapp_campaign',
      id: String(doc._id),
      href: '/marketing/whatsapp-campanhas',
      message: clientIds.length
        ? `Rascunho WhatsApp criado com ${clientIds.length} contato(s) — pendente de aprovação no envio.`
        : 'Rascunho de campanha WhatsApp criado (pendente de aprovação).',
    };
  }

  if (action.type === 'journey_batch') {
    const clientIds = (payload.clientIds || []).filter((id) =>
      mongoose.Types.ObjectId.isValid(id)
    );
    let clients = [];
    if (clientIds.length) {
      clients = await Client.find({ _id: { $in: clientIds }, userId })
        .select('name phone')
        .lean();
    } else {
      const limit = Math.min(Number(payload.limit) || 10, 15);
      clients = await Client.find({
        userId,
        category: { $in: ['lead', 'cliente'] },
      })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .select('name phone')
        .lean();
    }

    const type = payload.type || 'stale_lead';
    const createdIds = [];
    for (const client of clients) {
      const doc = await CommercialAction.create({
        ...createFields,
        userId,
        clientId: client._id,
        clientName: client.name || '',
        phone: client.phone || '',
        source: 'agent',
        type,
        status: 'pending',
        priority: action.priority || 60,
        reason: action.rationale || 'Ação do playbook de vendas',
        suggestedAction: action.title,
        suggestedMessage: action.suggestedMessage || '',
        href: `/jornada?clientId=${client._id}`,
        agentName: 'WinningMonthStrategistAgent',
      });
      createdIds.push(String(doc._id));
    }

    return {
      kind: 'commercial_actions',
      id: createdIds.join(','),
      href: '/jornada',
      message: `${createdIds.length} ação(ões) criadas na fila comercial.`,
    };
  }

  if (action.type === 'lead_gen_focus') {
    return {
      kind: 'lead_gen_focus',
      id: payload.source || 'form',
      href: '/formularios/novo',
      message:
        'Próximo passo: criar formulário ou campanha de captura. Use a mensagem sugerida no anúncio/bio.',
    };
  }

  if (action.type === 'upsell_focus') {
    return {
      kind: 'upsell_focus',
      id: (payload.procedureNames || []).slice(0, 3).join('|'),
      href: '/',
      message:
        `Foco de upsell ativo: ${(payload.procedureNames || []).slice(0, 3).join(', ') || 'mix âncora'}. `
        + 'Ofereça em cada atendimento da agenda.',
    };
  }

  if (action.type === 'procedure_push') {
    return {
      kind: 'procedure_push',
      id: (payload.procedureNames || []).slice(0, 5).join('|'),
      href: '/vendas',
      message:
        `Âncoras da semana: ${(payload.procedureNames || []).slice(0, 5).join(', ') || 'mix de ticket'}.`,
    };
  }

  return {
    kind: 'note',
    id: action.localId,
    href: action.hrefHint || '/playbook-vendas',
    message: 'Ação aprovada e registrada.',
  };
}

async function approvePlaybookAction(userId, localId, { approveAll = false } = {}, req = null) {
  const run = await SalesPlaybookRun.findOne({ userId, status: 'ready' }).sort({
    generatedAt: -1,
  });
  if (!run) {
    const err = new Error('Nenhum playbook ativo encontrado');
    err.statusCode = 404;
    throw err;
  }

  const targets = approveAll
    ? run.actions.filter((a) => a.status === 'proposed')
    : run.actions.filter((a) => a.localId === localId && a.status === 'proposed');

  if (!targets.length) {
    const err = new Error(approveAll ? 'Nenhuma ação pendente' : 'Ação não encontrada ou já processada');
    err.statusCode = 404;
    throw err;
  }

  for (const action of targets) {
    const executedRef = await materializeAction(userId, action, req);
    action.status = executedRef.kind === 'note' || executedRef.kind?.includes('focus') || executedRef.kind === 'procedure_push' || executedRef.kind === 'lead_gen_focus'
      ? 'approved'
      : 'executed';
    // Keep operational focuses as approved; materializing artifacts as executed
    if (
      executedRef.kind === 'whatsapp_campaign'
      || executedRef.kind === 'commercial_actions'
    ) {
      action.status = 'executed';
    } else {
      action.status = 'approved';
    }
    action.approvedAt = new Date();
    action.executedRef = executedRef;
  }

  await run.save();
  return formatRun(run);
}

async function dematerializeAction(userId, action) {
  const ref = action.executedRef || {};
  if (ref.kind === 'whatsapp_campaign' && ref.id && mongoose.Types.ObjectId.isValid(ref.id)) {
    const doc = await WhatsAppCampaign.findOne({ _id: ref.id, userId });
    if (doc && doc.status === 'pending_approval') {
      await WhatsAppCampaign.deleteOne({ _id: doc._id });
    }
  }

  if (ref.kind === 'commercial_actions' && ref.id) {
    const ids = String(ref.id)
      .split(',')
      .map((s) => s.trim())
      .filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (ids.length) {
      await CommercialAction.updateMany(
        {
          _id: { $in: ids },
          userId,
          status: { $in: ['pending', 'snoozed'] },
        },
        { $set: { status: 'dismissed' } }
      );
    }
  }
}

async function unapprovePlaybookAction(userId, localId) {
  const run = await SalesPlaybookRun.findOne({ userId, status: 'ready' }).sort({
    generatedAt: -1,
  });
  if (!run) {
    const err = new Error('Nenhum playbook ativo encontrado');
    err.statusCode = 404;
    throw err;
  }

  const action = run.actions.find((a) => a.localId === localId);
  if (!action || !['approved', 'executed'].includes(action.status)) {
    const err = new Error('Só é possível cancelar ações já aprovadas');
    err.statusCode = 400;
    throw err;
  }

  await dematerializeAction(userId, action);
  action.status = 'proposed';
  action.approvedAt = null;
  action.rejectedAt = null;
  action.executedRef = { kind: '', id: '', href: '', message: '' };
  await run.save();
  return formatRun(run);
}

async function rejectPlaybookAction(userId, localId) {
  const run = await SalesPlaybookRun.findOne({ userId, status: 'ready' }).sort({
    generatedAt: -1,
  });
  if (!run) {
    const err = new Error('Nenhum playbook ativo encontrado');
    err.statusCode = 404;
    throw err;
  }

  const action = run.actions.find((a) => a.localId === localId);
  if (!action || action.status !== 'proposed') {
    const err = new Error('Ação não encontrada ou já processada');
    err.statusCode = 404;
    throw err;
  }

  action.status = 'rejected';
  action.rejectedAt = new Date();
  await run.save();
  return formatRun(run);
}

module.exports = {
  compactFactsForAgent,
  normalizeActions,
  formatRun,
  generateSalesPlaybook,
  getLatestSalesPlaybook,
  approvePlaybookAction,
  rejectPlaybookAction,
  unapprovePlaybookAction,
  materializeAction,
  dematerializeAction,
};
