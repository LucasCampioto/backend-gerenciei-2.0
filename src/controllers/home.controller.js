const {
  scopeUserId,
  actorScopedTenantFilter,
  andFilters,
  isOrgAdminRequest,
} = require('../utils/tenantScope');
const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const User = require('../models/User');
const DailyBriefing = require('../models/DailyBriefing');
const { getEvents } = require('../services/googleCalendar.service');
const { buildActionQueue } = require('../services/actionQueue.service');
const features = require('../config/features');
const {
  buildClosingQueue,
  runDailyAiAnalyses,
} = require('../services/commercialIntelligence.service');
const { buildAppointmentUpsells } = require('../services/appointmentUpsell.service');
const aiDailyCache = require('../services/aiDailyCache.service');

/** Clínica opera em horário de Brasília (sem DST desde 2019). */
const CLINIC_TZ_OFFSET = '-03:00';

function formatDateKeyInClinic(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(date); // YYYY-MM-DD
}

function startOfDay(date = new Date()) {
  const key = formatDateKeyInClinic(date);
  return new Date(`${key}T00:00:00.000${CLINIC_TZ_OFFSET}`);
}

function endOfDay(date = new Date()) {
  const key = formatDateKeyInClinic(date);
  return new Date(`${key}T23:59:59.999${CLINIC_TZ_OFFSET}`);
}

function formatDateKey(date = new Date()) {
  return formatDateKeyInClinic(date);
}

function clinicYesterday(date = new Date()) {
  // Meio-dia em SP do dia atual, menos 24h → cai no dia civil anterior em SP
  const key = formatDateKeyInClinic(date);
  const noonToday = new Date(`${key}T12:00:00.000${CLINIC_TZ_OFFSET}`);
  return new Date(noonToday.getTime() - 24 * 60 * 60 * 1000);
}

/** Segunda 00:00 (Brasília) da semana civil que contém `date`. */
function startOfWeekMonday(date = new Date()) {
  const key = formatDateKeyInClinic(date);
  const noon = new Date(`${key}T12:00:00.000${CLINIC_TZ_OFFSET}`);
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
  }).format(noon);
  const offsetDays = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[weekday] ?? 0;
  const mondayNoon = new Date(noon.getTime() - offsetDays * 24 * 60 * 60 * 1000);
  return startOfDay(mondayNoon);
}

function formatBRL(value) {
  return Number(value || 0).toFixed(2).replace('.', ',');
}

async function aggregateSalesForRange(req, start, end, createdByUserIdFilter = null) {
  const clauses = [
    actorScopedTenantFilter(req),
    { createdAt: { $gte: start, $lte: end } },
  ];
  if (
    isOrgAdminRequest(req) &&
    createdByUserIdFilter &&
    mongoose.Types.ObjectId.isValid(createdByUserIdFilter)
  ) {
    clauses.push({
      createdByUserId: new mongoose.Types.ObjectId(createdByUserIdFilter),
    });
  }

  const rows = await Sale.aggregate([
    { $match: andFilters(...clauses) },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        netValue: { $sum: '$netValue' },
        totalValue: { $sum: '$totalValue' },
        clientIds: { $addToSet: '$clientId' },
      },
    },
  ]);

  const clientIds = (rows[0]?.clientIds || []).filter(Boolean);
  return {
    count: rows[0]?.count ?? 0,
    netValue: rows[0]?.netValue ?? 0,
    totalValue: rows[0]?.totalValue ?? 0,
    clientsCount: clientIds.length,
  };
}

/** Breakdown por quem registrou — só faz sentido para admin/owner. */
async function aggregateSalesByCreator(req, start, end) {
  if (!isOrgAdminRequest(req)) return [];

  const rows = await Sale.aggregate([
    {
      $match: andFilters(actorScopedTenantFilter(req), {
        createdAt: { $gte: start, $lte: end },
      }),
    },
    {
      $group: {
        _id: '$createdByUserId',
        count: { $sum: 1 },
        netValue: { $sum: '$netValue' },
        totalValue: { $sum: '$totalValue' },
      },
    },
    { $sort: { netValue: -1 } },
  ]);

  const ids = rows.map((r) => r._id).filter(Boolean);
  const users = ids.length
    ? await User.find({ _id: { $in: ids } }).select('name').lean()
    : [];
  const nameById = new Map(users.map((u) => [String(u._id), u.name]));

  return rows.map((r) => {
    const id = r._id ? String(r._id) : null;
    return {
      createdByUserId: id,
      createdByName: id ? nameById.get(id) || 'Usuário' : 'Sem registro',
      count: r.count || 0,
      netValue: r.netValue || 0,
      totalValue: r.totalValue || 0,
    };
  });
}

function buildBriefingItems({
  todayEventsCount,
  todaySales,
  yesterdaySales,
  actionQueueCount,
  dueReturnsCount,
}) {
  const items = [];

  if (todayEventsCount > 0) {
    items.push(
      todayEventsCount === 1
        ? '1 agendamento na agenda hoje.'
        : `${todayEventsCount} agendamentos na agenda hoje.`
    );
  } else {
    items.push('Nenhum agendamento na agenda para hoje.');
  }

  if (todaySales.count > 0) {
    items.push(
      `Caixa do dia: ${todaySales.count} venda${todaySales.count === 1 ? '' : 's'} · R$ ${formatBRL(todaySales.netValue)}.`
    );
  } else {
    items.push('Ainda não há vendas registradas hoje.');
  }

  if (actionQueueCount > 0) {
    items.push(
      `${actionQueueCount} ação${actionQueueCount === 1 ? '' : 'ões'} na fila do CRM.`
    );
  }

  if (dueReturnsCount > 0) {
    items.push(
      `${dueReturnsCount} retorno${dueReturnsCount === 1 ? '' : 's'} devido${dueReturnsCount === 1 ? '' : 's'} nos próximos dias.`
    );
  }

  if (yesterdaySales.count > 0 || todaySales.count > 0) {
    const delta = todaySales.netValue - yesterdaySales.netValue;
    if (delta > 0) {
      items.push(`Faturamento líquido acima de ontem (+R$ ${formatBRL(delta)}).`);
    } else if (delta < 0) {
      items.push(`Faturamento líquido abaixo de ontem (−R$ ${formatBRL(Math.abs(delta))}).`);
    } else if (todaySales.count > 0) {
      items.push('Faturamento líquido igual ao de ontem até agora.');
    }
  }

  return items.slice(0, 4);
}

/** Resumo ao vivo de ontem (não usa briefing congelado). */
function buildYesterdaySummaryItems(yesterdaySales) {
  if (yesterdaySales.count > 0) {
    return [
      `Caixa de ontem: ${yesterdaySales.count} venda${yesterdaySales.count === 1 ? '' : 's'} · R$ ${formatBRL(yesterdaySales.netValue)}.`,
    ];
  }
  return ['Nenhuma venda registrada ontem.'];
}

async function loadTodayEvents(user) {
  let todayEvents = [];
  let calendarConnected = Boolean(user?.googleCalendarConnected);

  if (calendarConnected) {
    try {
      const calendarId = user.googleCalendarId || 'primary';
      const rawEvents = await getEvents(user._id || user.id, {
        calendarId,
        timeMin: startOfDay().toISOString(),
        timeMax: endOfDay().toISOString(),
        maxResults: 50,
      });
      todayEvents = (rawEvents || []).map((event) => ({
        id: event.id,
        title: event.title || event.summary || 'Sem título',
        summary: event.summary || event.title || 'Sem título',
        start: event.start,
        end: event.end,
        description: event.description || '',
        location: event.location || '',
      }));
    } catch {
      calendarConnected = false;
      todayEvents = [];
    }
  }

  return { todayEvents, calendarConnected };
}

async function getDailyHome(req, res, next) {
  try {
    const todayStart = startOfDay();
    const todayEnd = endOfDay();
    const yDay = clinicYesterday();
    const yesterdayStart = startOfDay(yDay);
    const yesterdayEnd = endOfDay(yDay);
    const weekStart = startOfWeekMonday();
    const prevWeekEnd = new Date(weekStart.getTime() - 1);
    const prevWeekStart = startOfWeekMonday(prevWeekEnd);
    const todayKey = formatDateKey();
    const yesterdayKey = formatDateKey(yDay);
    const weekStartKey = formatDateKey(weekStart);
    const createdByFilter =
      typeof req.query?.createdByUserId === 'string'
        ? req.query.createdByUserId.trim()
        : null;
    const userObjectId = new mongoose.Types.ObjectId(scopeUserId(req));

    const user = await User.findById(req.userId)
      .select('googleCalendarConnected googleCalendarId name')
      .lean();

    // Calendar + fila de regras + vendas + briefing ontem + caches de IA em paralelo.
    const [
      calendarResult,
      ruleQueue,
      todaySales,
      yesterdaySales,
      weekSales,
      prevWeekSales,
      todaySalesByCreator,
      weekSalesByCreator,
      directorCache,
      upsellsCache,
      closingRankCache,
    ] = await Promise.all([
      loadTodayEvents({ ...user, _id: req.userId }),
      buildActionQueue(scopeUserId(req)).catch(() => ({ items: [], dueReturnsCount: 0 })),
      aggregateSalesForRange(req, todayStart, todayEnd, createdByFilter),
      aggregateSalesForRange(req, yesterdayStart, yesterdayEnd, createdByFilter),
      aggregateSalesForRange(req, weekStart, todayEnd, createdByFilter),
      aggregateSalesForRange(req, prevWeekStart, prevWeekEnd, createdByFilter),
      aggregateSalesByCreator(req, todayStart, todayEnd),
      aggregateSalesByCreator(req, weekStart, todayEnd),
      aiDailyCache.getDaily(scopeUserId(req), 'director'),
      aiDailyCache.getDaily(scopeUserId(req), 'upsells'),
      aiDailyCache.getDaily(scopeUserId(req), 'closing_rank'),
    ]);

    let { todayEvents, calendarConnected } = calendarResult;

    const now = new Date();
    const recovered = await require('../services/platformAttribution.service')
      .getRecoveredRevenue(scopeUserId(req), { from: new Date(now.getFullYear(), now.getMonth(), 1) })
      .catch(() => null);

    // Sempre sincroniza regras/valores (sem LLM). Ranking Agno só no job diário.
    const closingQueue = await buildClosingQueue(scopeUserId(req), {
      refresh: true,
      ruleQueue,
      runAiRank: false,
    }).catch(() => ({
      items: [],
      count: 0,
      totalExpectedValue: 0,
    }));

    const visibleClosingItems = closingQueue.items.slice(0, 6);
    const visibleClosingTotal = visibleClosingItems.reduce(
      (sum, item) => sum + (item.expectedValue || 0),
      0
    );

    const briefingItems = buildBriefingItems({
      todayEventsCount: todayEvents.length,
      todaySales,
      yesterdaySales,
      actionQueueCount: closingQueue.count || ruleQueue.items.length,
      dueReturnsCount: ruleQueue.dueReturnsCount,
    });

    // Upsells: cache do dia ou heurística rápida (sem LLM).
    // Eventos sem item no cache são recalculados (ex.: match "contém" no catálogo).
    let appointmentUpsells = upsellsCache?.payload?.items || [];
    if (!upsellsCache?.payload) {
      appointmentUpsells = await buildAppointmentUpsells(scopeUserId(req), todayEvents, {
        skipCache: true,
        useAi: false,
      }).catch(() => []);
    } else {
      const covered = new Set(appointmentUpsells.map((item) => item.eventId));
      const missingEvents = todayEvents.filter((event) => !covered.has(event.id));
      if (missingEvents.length) {
        const extra = await buildAppointmentUpsells(scopeUserId(req), missingEvents, {
          skipCache: true,
          useAi: false,
        }).catch(() => []);
        if (extra.length) {
          appointmentUpsells = [...appointmentUpsells, ...extra];
        }
      }
    }

    const upsellByEvent = new Map(
      appointmentUpsells.map((recommendation) => [
        recommendation.eventId,
        recommendation,
      ])
    );
    todayEvents = todayEvents.map((event) => ({
      ...event,
      upsellRecommendation: upsellByEvent.get(event.id) || null,
    }));

    // Diretor: cache do dia ou narrativa rule-based rápida (sem LLM no request).
    const directorFacts = {
      queueCount: closingQueue.count,
      revenueAtRisk: visibleClosingTotal,
      todayNet: todaySales.netValue,
      todaySalesCount: todaySales.count,
      dueReturnsCount: ruleQueue.dueReturnsCount,
      topActions: visibleClosingItems.slice(0, 5),
      anomalies: [],
    };

    let director = directorCache?.payload || null;
    if (!director) {
      director = {
        narrative: [
          closingQueue.count > 0
            ? `Você tem ${closingQueue.count} contato${closingQueue.count === 1 ? '' : 's'} prioritário${closingQueue.count === 1 ? '' : 's'} hoje${visibleClosingTotal > 0 ? `, somando cerca de R$ ${Math.round(visibleClosingTotal).toLocaleString('pt-BR')} em receita potencial.` : '.'}`
            : 'A fila comercial está limpa — nenhum contato prioritário pendente.',
          todaySales.count > 0
            ? `Hoje já ${todaySales.count === 1 ? 'foi' : 'foram'} ${todaySales.count} venda${todaySales.count === 1 ? '' : 's'}, com caixa líquido de R$ ${Math.round(todaySales.netValue).toLocaleString('pt-BR')}.`
            : 'Ainda não há vendas registradas hoje; priorize os contatos de maior valor.',
        ].join(' '),
        anomalies: [],
        ownerActions: visibleClosingItems.slice(0, 3).map((a) => ({
          title: a.clientName
            ? `${a.suggestedAction || 'Contato'} — ${a.clientName}`
            : a.suggestedAction || a.reason,
          clientId: a.clientId,
          expectedValue: a.expectedValue || 0,
          why: a.expectedValueReason
            ? `${a.reason} · ${a.expectedValueReason}`
            : a.reason,
        })),
        revenueAtRisk: visibleClosingTotal,
        source: 'rule',
        fromCache: false,
      };
    } else {
      director = { ...director, fromCache: true };
    }

    // Persiste briefing rule-based só se mudou.
    const existingBriefing = await DailyBriefing.findOne({
      userId: userObjectId,
      date: todayKey,
    }).lean();
    const nextItems = briefingItems.slice(0, 4);
    const sameItems = existingBriefing
      && JSON.stringify(existingBriefing.items || []) === JSON.stringify(nextItems);
    if (!sameItems) {
      await DailyBriefing.findOneAndUpdate(
        { userId: userObjectId, date: todayKey },
        { $set: { items: nextItems } },
        { upsert: true, new: true }
      );
    }

    const campaignService = require('../services/whatsappCampaign.service');
    let whatsappCampaigns = { dateKey: todayKey, pendingCount: 0, items: [] };
    try {
      // Recurso oculto: só gera campanhas (IA) com FEATURE_WA_DAILY_CAMPAIGNS=1.
      if (!features.dailyCampaignsEnabled()) throw Object.assign(new Error('disabled'), { silent: true });
      // Sempre via IA; troca pending legado (rule_fallback) por campanhas do Agno.
      whatsappCampaigns = await campaignService.ensureAgentDailyCampaigns(scopeUserId(req));
      if (whatsappCampaigns.pendingCount) {
        await aiDailyCache
          .saveDaily(scopeUserId(req), 'wa_campaigns', {
            payload: {
              dateKey: whatsappCampaigns.dateKey,
              count: whatsappCampaigns.pendingCount,
              source: 'agent',
            },
            source: 'agent',
            promptVersion: 'commercial-v1',
          })
          .catch(() => {});
      }
    } catch (err) {
      if (!err.silent) console.warn('[home] whatsapp campaigns:', err.message);
    }

    res.json({
      success: true,
      data: {
        date: todayKey,
        greetingName: user?.name?.split(' ')[0] || 'usuário',
        calendarConnected,
        todayEvents,
        todaySales: {
          count: todaySales.count,
          netValue: todaySales.netValue,
          totalValue: todaySales.totalValue,
        },
        todaySalesByCreator,
        yesterdaySales: {
          count: yesterdaySales.count,
          netValue: yesterdaySales.netValue,
        },
        salesVisibility: isOrgAdminRequest(req) ? 'organization' : 'own',
        actionQueue: (closingQueue.items.length ? closingQueue.items : ruleQueue.items).slice(0, 8),
        actionQueueCount: closingQueue.count || ruleQueue.items.length,
        dueReturnsCount: ruleQueue.dueReturnsCount,
        // Resumo do motor de recuperação (todas as pessoas, não só as 6 do card).
        recovery: {
          people: ruleQueue.totalCount ?? ruleQueue.items.length,
          expectedValue: ruleQueue.totalExpectedValue || 0,
          recoveredThisMonth: recovered?.total || 0,
          recoveredSalesThisMonth: recovered?.salesCount || 0,
        },
        closingQueue: {
          items: visibleClosingItems,
          count: closingQueue.count,
          totalExpectedValue: visibleClosingTotal,
        },
        whatsappCampaigns,
        director,
        weeklyBriefing: {
          weekStart: weekStartKey,
          weekEnd: todayKey,
          netValue: weekSales.netValue,
          salesCount: weekSales.count,
          clientsCount: weekSales.clientsCount,
          avgTicket:
            weekSales.count > 0 ? weekSales.netValue / weekSales.count : 0,
          vsPrevWeekNet:
            Math.round((weekSales.netValue - prevWeekSales.netValue) * 100) / 100,
          dueReturnsCount: ruleQueue.dueReturnsCount || 0,
          closingQueueCount: closingQueue.count || 0,
          byCreator: weekSalesByCreator,
        },
        briefing: {
          date: todayKey,
          items: nextItems,
        },
        // Sempre ao vivo (não reaproveita briefing congelado do dia anterior)
        yesterdayBriefing: {
          date: yesterdayKey,
          items: buildYesterdaySummaryItems(yesterdaySales),
        },
        aiCache: {
          closingRank: Boolean(closingRankCache?.payload),
          director: Boolean(directorCache?.payload),
          upsells: Boolean(upsellsCache?.payload),
          waCampaigns: Boolean((await aiDailyCache.getDaily(scopeUserId(req), 'wa_campaigns').catch(() => null))?.payload)
            || whatsappCampaigns.pendingCount > 0,
        },
      },
    });

    // Primeira abertura do dia: dispara análises de IA em background.
    const waCampaignsCache = await aiDailyCache.getDaily(scopeUserId(req), 'wa_campaigns').catch(() => null);
    const needsDailyAi = !closingRankCache?.payload
      || !directorCache?.payload
      || !upsellsCache?.payload
      || (features.dailyCampaignsEnabled() && !waCampaignsCache?.payload);
    if (needsDailyAi) {
      setImmediate(() => {
        runDailyAiAnalyses(scopeUserId(req), {
          todayEvents,
          directorFacts,
        }).catch((err) => {
          console.warn('[home] daily AI skipped:', err.message);
        });
      });
    }
  } catch (error) {
    next(error);
  }
}

module.exports = { getDailyHome };
