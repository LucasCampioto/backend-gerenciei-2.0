const crypto = require('crypto');
const mongoose = require('mongoose');
const PlatformTouchpoint = require('../models/PlatformTouchpoint');
const Client = require('../models/Client');
const Sale = require('../models/Sale');
const Campaign = require('../models/Campaign');
const Form = require('../models/Form');
const WhatsAppOutbox = require('../models/WhatsAppOutbox');

const WHATSAPP_KIND_TO_FEATURE = {
  funnel_welcome: 'whatsapp_funnel_welcome',
  daily_campaign: 'whatsapp_daily_campaign',
  simulation_invite: 'whatsapp_simulation_invite',
  agenda_noshow: 'whatsapp_noshow',
  inactive_return: 'whatsapp_inactive_return',
  agenda_reminder: 'whatsapp_agenda_reminder',
};

const FEATURE_LABELS = {
  agenda_upsell: 'Upsell na agenda',
  campaign: 'Campanha de marketing',
  form: 'Formulário',
  commercial_journey: 'Jornada comercial',
  whatsapp_funnel_welcome: 'WhatsApp boas-vindas',
  whatsapp_daily_campaign: 'Campanhas do dia',
  whatsapp_simulation_invite: 'Convite simulação',
  whatsapp_noshow: 'Não compareceu',
  whatsapp_inactive_return: 'Retorno inativos',
  whatsapp_agenda_reminder: 'Confirmação agenda',
  whatsapp_reactivation: 'Reativação manual',
  whatsapp_recovery: 'Recuperar vendas',
};

const WHATSAPP_FEATURES = Object.values(WHATSAPP_KIND_TO_FEATURE).concat(['whatsapp_reactivation', 'whatsapp_recovery']);

/** Venda só conta como recuperada se acontecer até N dias depois do contato. */
const ATTRIBUTION_WINDOW_DAYS = 7;
const ATTRIBUTION_WINDOW_MS = ATTRIBUTION_WINDOW_DAYS * 24 * 60 * 60 * 1000;

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function newSuggestionId() {
  return crypto.randomUUID();
}

function parseDateRange(startDate, endDate) {
  const range = {};
  if (startDate) range.$gte = new Date(startDate);
  if (endDate) {
    const parsedEnd = new Date(endDate);
    if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate.trim())) {
      parsedEnd.setUTCHours(23, 59, 59, 999);
    }
    range.$lte = parsedEnd;
  }
  return range;
}

function allocateItemsNetValue(sale) {
  const items = sale.items || [];
  const grossTotal = items.reduce((sum, item) => sum + (item.totalValue || 0), 0);
  const netValue = sale.netValue || 0;
  const discount = sale.discount || 0;
  return items.map((item) => {
    const netAllocated = grossTotal > 0
      ? netValue * ((item.totalValue || 0) / grossTotal)
      : 0;
    return {
      ...item,
      procedureId: item.procedureId ? String(item.procedureId) : null,
      netAllocated: round2(netAllocated),
    };
  });
}

function computeUpsellAttributedAmount(sale, procedureId) {
  if (!procedureId) return 0;
  const pid = String(procedureId);
  const allocated = allocateItemsNetValue(sale);
  const amount = allocated
    .filter((item) => item.procedureId === pid)
    .reduce((sum, item) => sum + item.netAllocated, 0);
  return round2(amount);
}

function withSuggestionId(recommendation) {
  if (!recommendation) return recommendation;
  return {
    ...recommendation,
    suggestionId: recommendation.suggestionId || newSuggestionId(),
  };
}

async function recordTouchpoint(fields) {
  return PlatformTouchpoint.create(fields);
}

async function recordUpsellClick(userId, tenantFields, body) {
  const suggestionId = String(body.suggestionId || '').trim();
  if (!suggestionId) {
    const err = new Error('suggestionId é obrigatório');
    err.statusCode = 400;
    throw err;
  }

  const existing = await PlatformTouchpoint.findOne({ userId, suggestionId });
  if (existing) return existing;

  const clientId = body.clientId && mongoose.Types.ObjectId.isValid(body.clientId)
    ? new mongoose.Types.ObjectId(body.clientId)
    : null;
  const procedureId = body.procedureId && mongoose.Types.ObjectId.isValid(body.procedureId)
    ? new mongoose.Types.ObjectId(body.procedureId)
    : null;

  return recordTouchpoint({
    ...tenantFields,
    userId,
    feature: 'agenda_upsell',
    action: 'clicked',
    suggestionId,
    eventId: String(body.eventId || ''),
    clientId,
    procedureId,
    meta: {
      currentProcedureId: body.currentProcedureId || null,
      clientName: body.clientName || '',
    },
  });
}

async function recordJourneyClick(userId, tenantFields, body) {
  const clientId = body.clientId && mongoose.Types.ObjectId.isValid(body.clientId)
    ? new mongoose.Types.ObjectId(body.clientId)
    : null;
  if (!clientId) {
    const err = new Error('clientId é obrigatório');
    err.statusCode = 400;
    throw err;
  }

  return recordTouchpoint({
    ...tenantFields,
    userId,
    feature: 'commercial_journey',
    action: 'clicked',
    clientId,
    meta: {
      cta: body.cta || 'register_sale',
      clientName: body.clientName || '',
    },
  });
}

async function recordCaptureTouchpoint(userId, tenantFields, payload) {
  const { feature, clientId, campaignId, campaignLeadId, formId, meta } = payload;
  if (!clientId) return null;

  const query = {
    userId,
    feature,
    action: 'captured',
    clientId,
  };
  if (campaignLeadId) query.campaignLeadId = campaignLeadId;
  if (formId) query.formId = formId;

  const existing = await PlatformTouchpoint.findOne(query).select('_id');
  if (existing) return existing;

  return recordTouchpoint({
    ...tenantFields,
    userId,
    feature,
    action: 'captured',
    clientId,
    campaignId: campaignId || null,
    campaignLeadId: campaignLeadId || null,
    formId: formId || null,
    meta: meta || {},
  });
}

async function recordWhatsAppSent(outboxItem) {
  if (!outboxItem || outboxItem.status !== 'sent') return null;

  const feature = WHATSAPP_KIND_TO_FEATURE[outboxItem.kind];
  if (!feature) return null;

  const existing = await PlatformTouchpoint.findOne({
    userId: outboxItem.userId,
    outboxId: outboxItem._id,
  }).select('_id');
  if (existing) return existing;

  return recordTouchpoint({
    userId: outboxItem.userId,
    organizationId: outboxItem.organizationId || null,
    feature,
    action: 'sent',
    clientId: outboxItem.clientId || null,
    outboxId: outboxItem._id,
    campaignId: outboxItem.campaignId || null,
    meta: {
      kind: outboxItem.kind,
      ...(outboxItem.meta || {}),
    },
  });
}

async function recordReactivationTouchpoint(userId, tenantFields, clientId, action, meta = {}) {
  if (!clientId) return null;
  const cid = mongoose.Types.ObjectId.isValid(clientId)
    ? new mongoose.Types.ObjectId(clientId)
    : null;
  if (!cid) return null;

  return recordTouchpoint({
    ...tenantFields,
    userId,
    feature: 'whatsapp_reactivation',
    action,
    clientId: cid,
    meta,
  });
}

async function recordRecoveryTouchpoint(userId, tenantFields, clientId, { trigger, commercialActionId = null } = {}) {
  if (!clientId) return null;
  return recordTouchpoint({
    ...tenantFields,
    userId,
    feature: 'whatsapp_recovery',
    action: 'sent',
    clientId,
    commercialActionId,
    meta: { trigger: trigger || null },
  });
}

/**
 * Vendas recuperadas pela página Recuperar vendas no período, por gatilho.
 */
async function getRecoveredRevenue(userId, { from, to = new Date() } = {}) {
  const userObjectId = new mongoose.Types.ObjectId(String(userId));
  const sales = await Sale.find({
    userId: userObjectId,
    isDemo: { $ne: true },
    createdAt: { $gte: from, $lte: to },
    'platformAttribution.feature': 'whatsapp_recovery',
  })
    .select('clientName netValue createdAt platformAttribution')
    .sort({ createdAt: -1 })
    .lean();

  const touchpointIds = sales.map((s) => s.platformAttribution?.touchpointId).filter(Boolean);
  const touchpoints = touchpointIds.length
    ? await PlatformTouchpoint.find({ _id: { $in: touchpointIds } }).select('meta createdAt').lean()
    : [];
  const tpById = new Map(touchpoints.map((t) => [String(t._id), t]));

  const byTrigger = new Map();
  let total = 0;
  for (const sale of sales) {
    const amount = Number(sale.platformAttribution?.attributedAmount ?? sale.netValue ?? 0);
    total += amount;
    const tp = tpById.get(String(sale.platformAttribution?.touchpointId));
    const trigger = tp?.meta?.trigger || 'unknown';
    const days = tp ? Math.max(0, (new Date(sale.createdAt) - new Date(tp.createdAt)) / 86400000) : null;
    if (!byTrigger.has(trigger)) byTrigger.set(trigger, { trigger, sales: 0, amount: 0, daysSum: 0, daysCount: 0 });
    const row = byTrigger.get(trigger);
    row.sales += 1;
    row.amount += amount;
    if (days != null) {
      row.daysSum += days;
      row.daysCount += 1;
    }
  }

  return {
    total: round2(total),
    salesCount: sales.length,
    byTrigger: [...byTrigger.values()]
      .map((r) => ({
        trigger: r.trigger,
        sales: r.sales,
        amount: round2(r.amount),
        avgDaysToSale: r.daysCount ? Math.round((r.daysSum / r.daysCount) * 10) / 10 : null,
      }))
      .sort((a, b) => b.amount - a.amount),
  };
}

async function resolveUpsellAttribution(userId, sale, payload) {
  const suggestionId = String(payload?.suggestionId || '').trim();
  if (!suggestionId) return null;

  const touchpoint = await PlatformTouchpoint.findOne({
    userId,
    suggestionId,
    feature: 'agenda_upsell',
    action: 'clicked',
  });
  if (!touchpoint) return null;

  const procedureId = payload.procedureId || touchpoint.procedureId;
  const attributedAmount = computeUpsellAttributedAmount(sale, procedureId);
  if (attributedAmount <= 0) return null;

  const procedureIds = [];
  if (procedureId) {
    procedureIds.push(
      mongoose.Types.ObjectId.isValid(procedureId)
        ? new mongoose.Types.ObjectId(procedureId)
        : procedureId
    );
  }

  return {
    feature: 'agenda_upsell',
    confidence: 'high',
    touchpointId: touchpoint._id,
    suggestionId,
    attributedProcedureIds: procedureIds,
    attributedAmount,
  };
}

async function resolveJourneyAttribution(userId, touchpointId) {
  if (!touchpointId || !mongoose.Types.ObjectId.isValid(touchpointId)) return null;
  const touchpoint = await PlatformTouchpoint.findOne({
    _id: touchpointId,
    userId,
    feature: 'commercial_journey',
  });
  if (!touchpoint) return null;

  return {
    feature: 'commercial_journey',
    confidence: 'high',
    touchpointId: touchpoint._id,
    attributedProcedureIds: [],
    attributedAmount: null,
  };
}

async function resolveOriginAttribution(userId, clientId) {
  const client = await Client.findOne({ _id: clientId, userId })
    .select('sourceCampaignId sourceFormId')
    .lean();
  if (!client) return null;

  if (client.sourceCampaignId) {
    return {
      feature: 'campaign',
      confidence: 'high',
      campaignId: client.sourceCampaignId,
      attributedProcedureIds: [],
      attributedAmount: null,
    };
  }
  if (client.sourceFormId) {
    return {
      feature: 'form',
      confidence: 'high',
      formId: client.sourceFormId,
      attributedProcedureIds: [],
      attributedAmount: null,
    };
  }
  return null;
}

async function resolveWhatsAppAttribution(userId, clientId, saleDate, { features = WHATSAPP_FEATURES } = {}) {
  const until = saleDate ? new Date(saleDate) : new Date();
  const since = new Date(until.getTime() - ATTRIBUTION_WINDOW_MS);
  const touchpoint = await PlatformTouchpoint.findOne({
    userId,
    clientId,
    feature: { $in: features },
    action: { $in: ['sent', 'contacted', 'clicked'] },
    createdAt: { $gte: since, $lte: until },
  })
    .sort({ createdAt: -1 })
    .lean();

  if (!touchpoint) return null;

  return {
    feature: touchpoint.feature,
    confidence: 'high',
    touchpointId: touchpoint._id,
    outboxId: touchpoint.outboxId || null,
    attributedProcedureIds: [],
    attributedAmount: null,
  };
}

async function resolveAttributionForSale(userId, sale, body = {}) {
  const clientId = sale.clientId;
  if (!clientId) return null;

  const explicit = body.platformAttribution;
  if (explicit?.feature === 'agenda_upsell') {
    const upsell = await resolveUpsellAttribution(userId, sale, explicit);
    if (upsell) {
      if (upsell.attributedAmount == null) upsell.attributedAmount = sale.netValue;
      return upsell;
    }
  } else if (explicit?.feature === 'commercial_journey' && explicit.touchpointId) {
    const journey = await resolveJourneyAttribution(userId, explicit.touchpointId);
    if (journey) {
      journey.attributedAmount = sale.netValue;
      return journey;
    }
  }

  const journeyTouchpointId = body.journeyTouchpointId || explicit?.touchpointId;
  if (body.source === 'commercial_journey' && journeyTouchpointId) {
    const journey = await resolveJourneyAttribution(userId, journeyTouchpointId);
    if (journey) {
      journey.attributedAmount = sale.netValue;
      return journey;
    }
  }

  // Contato 1 a 1 da página Recuperar vendas nos últimos 7 dias vale mais
  // do que a origem do cadastro (que seria atribuída para sempre).
  const recovery = await resolveWhatsAppAttribution(userId, clientId, sale.createdAt, {
    features: ['whatsapp_recovery'],
  });
  if (recovery) {
    recovery.attributedAmount = sale.netValue;
    return recovery;
  }

  const origin = await resolveOriginAttribution(userId, clientId);
  if (origin) {
    origin.attributedAmount = sale.netValue;
    return origin;
  }

  const whatsapp = await resolveWhatsAppAttribution(userId, clientId, sale.createdAt);
  if (whatsapp) {
    whatsapp.attributedAmount = sale.netValue;
    return whatsapp;
  }

  return null;
}

async function applyAttributionToSale(sale, attribution) {
  if (!attribution || !attribution.feature) return;
  sale.platformAttribution = {
    feature: attribution.feature,
    confidence: attribution.confidence || 'high',
    touchpointId: attribution.touchpointId || null,
    suggestionId: attribution.suggestionId || null,
    campaignId: attribution.campaignId || null,
    formId: attribution.formId || null,
    outboxId: attribution.outboxId || null,
    attributedProcedureIds: attribution.attributedProcedureIds || [],
    attributedAmount: round2(attribution.attributedAmount ?? sale.netValue ?? 0),
  };
}

async function aggregatePlatformImpact(userId, startDate, endDate) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const createdAt = parseDateRange(startDate, endDate);

  const [attributedSales, totalAgg, clickCount, captureCounts, waSentCounts] = await Promise.all([
    Sale.find({
      userId: userObjectId,
      createdAt,
      isDemo: { $ne: true },
      'platformAttribution.feature': { $exists: true, $ne: null },
    })
      .select('clientName netValue totalValue createdAt platformAttribution items')
      .sort({ createdAt: -1 })
      .lean(),
    Sale.aggregate([
      {
        $match: {
          userId: userObjectId,
          createdAt,
          isDemo: { $ne: true },
        },
      },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$netValue' },
          salesCount: { $sum: 1 },
        },
      },
    ]),
    PlatformTouchpoint.countDocuments({
      userId: userObjectId,
      feature: 'agenda_upsell',
      action: 'clicked',
      createdAt,
    }),
    PlatformTouchpoint.aggregate([
      {
        $match: {
          userId: userObjectId,
          action: 'captured',
          feature: { $in: ['campaign', 'form'] },
        },
      },
      { $group: { _id: '$feature', count: { $sum: 1 } } },
    ]),
    WhatsAppOutbox.aggregate([
      {
        $match: {
          userId: userObjectId,
          status: 'sent',
          createdAt,
        },
      },
      { $group: { _id: '$kind', count: { $sum: 1 } } },
    ]),
  ]);

  const totalRevenue = round2(totalAgg[0]?.totalRevenue || 0);
  const totalSalesCount = totalAgg[0]?.salesCount || 0;
  const attributedRevenue = round2(
    attributedSales.reduce((sum, row) => sum + (row.platformAttribution?.attributedAmount || 0), 0)
  );
  const attributedSalesCount = attributedSales.length;
  const revenueSharePct = totalRevenue > 0
    ? round2((attributedRevenue / totalRevenue) * 100)
    : 0;

  const byFeatureMap = new Map();
  for (const row of attributedSales) {
    const feature = row.platformAttribution?.feature || 'unknown';
    if (!byFeatureMap.has(feature)) {
      byFeatureMap.set(feature, { feature, salesCount: 0, revenue: 0 });
    }
    const entry = byFeatureMap.get(feature);
    entry.salesCount += 1;
    entry.revenue = round2(entry.revenue + (row.platformAttribution?.attributedAmount || 0));
  }

  const upsellSales = attributedSales.filter(
    (row) => row.platformAttribution?.feature === 'agenda_upsell'
  ).length;
  const upsellConversionRate = clickCount > 0
    ? round2((upsellSales / clickCount) * 100)
    : 0;

  const byFeature = [...byFeatureMap.values()].map((row) => ({
    ...row,
    label: FEATURE_LABELS[row.feature] || row.feature,
    conversionRate: row.feature === 'agenda_upsell' ? upsellConversionRate : null,
    clicks: row.feature === 'agenda_upsell' ? clickCount : undefined,
  }));

  const campaignIds = [
    ...new Set(
      attributedSales
        .map((row) => row.platformAttribution?.campaignId)
        .filter(Boolean)
        .map(String)
    ),
  ];
  const campaigns = campaignIds.length
    ? await Campaign.find({ _id: { $in: campaignIds }, userId: userObjectId })
      .select('title')
      .lean()
    : [];
  const campaignTitleById = new Map(campaigns.map((c) => [String(c._id), c.title]));

  const byCampaign = [];
  const campaignMap = new Map();
  for (const row of attributedSales) {
    const cid = row.platformAttribution?.campaignId;
    if (!cid) continue;
    const key = String(cid);
    if (!campaignMap.has(key)) {
      campaignMap.set(key, { campaignId: key, title: campaignTitleById.get(key) || 'Campanha', salesCount: 0, revenue: 0 });
    }
    const entry = campaignMap.get(key);
    entry.salesCount += 1;
    entry.revenue = round2(entry.revenue + (row.platformAttribution?.attributedAmount || 0));
  }
  byCampaign.push(...campaignMap.values());

  const captureByFeature = Object.fromEntries(captureCounts.map((r) => [r._id, r.count]));
  const funnel = {
    campaignLeadsCaptured: captureByFeature.campaign || 0,
    formLeadsCaptured: captureByFeature.form || 0,
    clientsWithAttributedSale: attributedSales.filter(
      (row) => ['campaign', 'form'].includes(row.platformAttribution?.feature)
    ).length,
    attributedRevenueFromOrigin: round2(
      attributedSales
        .filter((row) => ['campaign', 'form'].includes(row.platformAttribution?.feature))
        .reduce((sum, row) => sum + (row.platformAttribution?.attributedAmount || 0), 0)
    ),
  };

  const waSentByKind = Object.fromEntries(waSentCounts.map((r) => [r._id, r.count]));
  const byAutomation = Object.entries(WHATSAPP_KIND_TO_FEATURE).map(([kind, feature]) => {
    const sent = waSentByKind[kind] || 0;
    const featureRows = attributedSales.filter((row) => row.platformAttribution?.feature === feature);
    const salesCount = featureRows.length;
    const revenue = round2(
      featureRows.reduce((sum, row) => sum + (row.platformAttribution?.attributedAmount || 0), 0)
    );
    return {
      kind,
      feature,
      label: FEATURE_LABELS[feature] || feature,
      sent,
      salesCount,
      revenue,
      conversionRate: sent > 0 ? round2((salesCount / sent) * 100) : 0,
    };
  });

  const reactivationRows = attributedSales.filter(
    (row) => row.platformAttribution?.feature === 'whatsapp_reactivation'
  );
  byAutomation.push({
    kind: 'reactivation_manual',
    feature: 'whatsapp_reactivation',
    label: FEATURE_LABELS.whatsapp_reactivation,
    sent: await PlatformTouchpoint.countDocuments({
      userId: userObjectId,
      feature: 'whatsapp_reactivation',
      action: { $in: ['contacted', 'clicked'] },
      createdAt,
    }),
    salesCount: reactivationRows.length,
    revenue: round2(
      reactivationRows.reduce((sum, row) => sum + (row.platformAttribution?.attributedAmount || 0), 0)
    ),
    conversionRate: 0,
  });
  const reactivationEntry = byAutomation[byAutomation.length - 1];
  if (reactivationEntry.sent > 0) {
    reactivationEntry.conversionRate = round2(
      (reactivationEntry.salesCount / reactivationEntry.sent) * 100
    );
  }

  const sales = attributedSales.map((row) => {
    const feature = row.platformAttribution?.feature || '';
    const procedureNames = (row.items || []).map((item) => item.procedureName).filter(Boolean);
    return {
      id: String(row._id),
      date: row.createdAt,
      clientName: row.clientName || '',
      feature,
      featureLabel: FEATURE_LABELS[feature] || feature,
      amount: row.platformAttribution?.attributedAmount || row.netValue || 0,
      procedures: procedureNames.join(', '),
    };
  });

  return {
    summary: {
      attributedRevenue,
      attributedSalesCount,
      totalRevenue,
      totalSalesCount,
      revenueSharePct,
      upsellClicks: clickCount,
      upsellConversionRate,
    },
    byFeature,
    byCampaign,
    funnel,
    byAutomation,
    sales,
  };
}

module.exports = {
  FEATURE_LABELS,
  WHATSAPP_KIND_TO_FEATURE,
  WHATSAPP_FEATURES,
  round2,
  newSuggestionId,
  withSuggestionId,
  recordUpsellClick,
  recordJourneyClick,
  recordCaptureTouchpoint,
  recordWhatsAppSent,
  recordReactivationTouchpoint,
  recordRecoveryTouchpoint,
  getRecoveredRevenue,
  resolveWhatsAppAttribution,
  ATTRIBUTION_WINDOW_DAYS,
  resolveAttributionForSale,
  applyAttributionToSale,
  computeUpsellAttributedAmount,
  aggregatePlatformImpact,
};
