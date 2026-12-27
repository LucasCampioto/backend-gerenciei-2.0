const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const User = require('../models/User');
const Client = require('../models/Client');
const WhatsAppReminderLog = require('../models/WhatsAppReminderLog');
const PlatformWhatsAppSettings = require('../models/PlatformWhatsAppSettings');
const PlatformWhatsAppLog = require('../models/PlatformWhatsAppLog');
const { getEvents } = require('./googleCalendar.service');
const { buildActionQueue } = require('./actionQueue.service');
const { buildClosingQueue } = require('./commercialIntelligence.service');
const wame = require('./wame.client');
const tyxter = require('./tyxter.client');
const tyxterService = require('./tyxter.service');
const {
  TEMPLATE_LANGUAGE,
  morningTemplateName,
  mapMorningTemplateVariables,
  getMorningMetaTemplatesUi,
} = require('./tyxterMorningDigest.templates');
const {
  getPlatformInstanceKey,
  isPlatformTyxterPreferred,
} = require('./platformWhatsApp.service');
const { stripPhoneDigits, isValidBrazilianPhone } = require('../utils/phoneMatch');

const CLINIC_TZ = 'America/Sao_Paulo';
const CLINIC_TZ_OFFSET = '-03:00';
const SEGMENT_DELAY_MS = 400;

const {
  DEFAULT_MORNING_TEMPLATE,
  DEFAULT_EVENING_TEMPLATE,
  DEFAULT_WEEKLY_TEMPLATE,
  DEFAULT_MORNING_TEMPLATES,
  DEFAULT_EVENING_TEMPLATES,
} = PlatformWhatsAppSettings;

const MORNING_SCENARIOS = [
  {
    id: 'dia_cheio',
    label: 'Com agenda',
    description: 'Quando há horários de atendimento no dia',
  },
  {
    id: 'dia_vazio',
    label: 'Sem agenda (foco comercial)',
    description:
      'Quando não há atendimento na agenda — dia para captação, reativação e fila',
  },
];

const EVENING_SCENARIOS = [
  {
    id: 'dia_cheio',
    label: 'Com atendimento/vendas',
    description: 'Quando houve agenda ou vendas no dia',
  },
  {
    id: 'dia_vazio',
    label: 'Sem atendimentos',
    description:
      'Quando o dia passou sem agenda/vendas — reforço de foco comercial, sem tom de cobrança',
  },
];

const AUTOMATIONS = [
  {
    id: 'resumo-manha',
    kind: 'morning_digest',
    title: 'Resumo da manhã',
    description:
      'Todo dia às 8:45 (Brasília) — com agenda ou dia livre para focar em crescimento',
    scheduleLabel: '8:45 (Brasília)',
    hour: 8,
    minute: 45,
    factsMode: 'daily',
    scenarios: MORNING_SCENARIOS,
    enabledField: 'morningDigestEnabled',
    templateField: 'morningDigestTemplate',
    templatesField: 'morningDigestTemplates',
    lastRunField: 'lastMorningDigestDateKey',
    defaultTemplate: DEFAULT_MORNING_TEMPLATE,
    defaultTemplates: DEFAULT_MORNING_TEMPLATES,
  },
  {
    id: 'resumo-noite',
    kind: 'evening_digest',
    title: 'Resumo do fim do dia',
    description:
      'Todo dia às 20:00 (Brasília) — com atendimento/vendas ou dia sem agenda',
    scheduleLabel: '20:00 (Brasília)',
    hour: 20,
    minute: 0,
    factsMode: 'daily',
    scenarios: EVENING_SCENARIOS,
    enabledField: 'eveningDigestEnabled',
    templateField: 'eveningDigestTemplate',
    templatesField: 'eveningDigestTemplates',
    lastRunField: 'lastEveningDigestDateKey',
    defaultTemplate: DEFAULT_EVENING_TEMPLATE,
    defaultTemplates: DEFAULT_EVENING_TEMPLATES,
  },
  {
    id: 'resumo-semana',
    kind: 'weekly_digest',
    title: 'Resumo da semana',
    description:
      'Todo domingo às 11:00 (Brasília) — faturamento, ticket, leads, conversões e dica',
    scheduleLabel: 'Domingo 11:00 (Brasília)',
    hour: 11,
    minute: 0,
    weekday: 0,
    factsMode: 'weekly',
    cadence: 'weekly',
    enabledField: 'weeklyDigestEnabled',
    templateField: 'weeklyDigestTemplate',
    lastRunField: 'lastWeeklyDigestWeekKey',
    defaultTemplate: DEFAULT_WEEKLY_TEMPLATE,
  },
];

function getAutomation(id) {
  return AUTOMATIONS.find((a) => a.id === id) || null;
}

function formatDateKeyInClinic(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function formatDateBr(date = new Date()) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: CLINIC_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function clinicHourMinute(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: CLINIC_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  return {
    hour: Number(parts.find((p) => p.type === 'hour')?.value || 0),
    minute: Number(parts.find((p) => p.type === 'minute')?.value || 0),
  };
}

function startOfDay(date = new Date()) {
  const key = formatDateKeyInClinic(date);
  return new Date(`${key}T00:00:00.000${CLINIC_TZ_OFFSET}`);
}

function endOfDay(date = new Date()) {
  const key = formatDateKeyInClinic(date);
  return new Date(`${key}T23:59:59.999${CLINIC_TZ_OFFSET}`);
}

/** 0=Dom … 6=Sáb no fuso da clínica */
function clinicWeekday(date = new Date()) {
  const wd = new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TZ,
    weekday: 'short',
  }).format(date);
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[wd] ?? 0;
}

function startOfWeekMonday(date = new Date()) {
  const key = formatDateKeyInClinic(date);
  const noon = new Date(`${key}T12:00:00.000${CLINIC_TZ_OFFSET}`);
  const offsetDays = clinicWeekday(noon) === 0 ? 6 : clinicWeekday(noon) - 1;
  const mondayNoon = new Date(noon.getTime() - offsetDays * 24 * 60 * 60 * 1000);
  return startOfDay(mondayNoon);
}

function formatWeekKey(date = new Date()) {
  return formatDateKeyInClinic(startOfWeekMonday(date));
}

function formatDayMonthBr(date = new Date()) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: CLINIC_TZ,
    day: '2-digit',
    month: '2-digit',
  }).format(date);
}

function formatWeekRangeLabel(weekStart, weekEnd) {
  return `${formatDayMonthBr(weekStart)} a ${formatDayMonthBr(weekEnd)}`;
}

function formatBRL(value) {
  return Number(value || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatSignedBRL(value) {
  const n = Number(value || 0);
  const abs = formatBRL(Math.abs(n));
  if (n > 0) return `+R$ ${abs}`;
  if (n < 0) return `-R$ ${abs}`;
  return `R$ ${abs}`;
}

function buildWeeklyTip({
  newLeads,
  converted,
  weekSales,
  prevWeekSales,
  dueReturns,
  actionCount,
}) {
  const conversionRate = newLeads > 0 ? converted / newLeads : null;
  if (newLeads === 0) {
    return 'Poucos leads novos — reforçe captação (indicação, formulários e campanhas).';
  }
  if (conversionRate != null && conversionRate < 0.2 && newLeads >= 3) {
    return 'Muitos leads entraram e poucos converteram — priorize qualificação e fechamento no início da semana.';
  }
  if (dueReturns >= 3) {
    return 'Tem retornos devidos no radar — reative esses contatos antes de buscar leads novos.';
  }
  if (actionCount >= 5) {
    return 'A fila de ações está cheia — limpe o comercial no começo da semana para liberar potencial.';
  }
  if (weekSales.netValue < prevWeekSales.netValue) {
    return 'Faturamento ficou abaixo da semana anterior — revise agenda, follow-ups e oportunidades quentes.';
  }
  if (converted === 0 && newLeads > 0) {
    return 'Nenhuma conversão na semana — escolha 3 leads quentes e faça contato direto amanhã.';
  }
  return 'Mantenha o ritmo: proteja a agenda e avance a fila comercial com foco nos leads mais quentes.';
}

/**
 * Foco diário rule-based (cita números).
 * Prioridade: leads parados → retornos → fila → captação.
 * Em dia sem agenda: tom de oportunidade (folga/atendimento off), não de cobrança.
 */
function buildDailyFocus(facts = {}, { kind, scenario } = {}) {
  const stale = Number(facts.staleLeadsCount || 0);
  const dueReturns = Number(facts.dueReturns || 0);
  const actionCount = Number(facts.actionCount || 0);
  const potential = Number(facts.closingPotential || 0);
  const newLeads7d = Number(facts.newLeadsLast7Days || 0);
  const events = Number(facts.todayEventsCount || 0);
  const salesCount = Number(facts.todaySales?.count || 0);
  const isEvening = kind === 'evening_digest';
  const offDay =
    scenario === 'dia_vazio' || (!isEvening && events === 0);

  if (offDay && !isEvening) {
    if (stale > 0) {
      return `Sem atendimento na agenda hoje — use o dia para reativar: você tem ${stale} lead(s) parado(s) há mais de 7 dias.`;
    }
    if (dueReturns > 0) {
      return `Sem atendimento na agenda hoje — bom momento para reativações: ${dueReturns} retorno(s) devido(s) no radar.`;
    }
    if (actionCount > 0) {
      return `Sem atendimento na agenda hoje — avance a fila: ${actionCount} ação(ões) (~R$ ${formatBRL(potential)} em potencial).`;
    }
    if (newLeads7d === 0) {
      return 'Sem atendimento na agenda hoje e 0 leads novos nos últimos 7 dias — poste nas redes, peça indicação e ative um formulário/campanha.';
    }
    return `Sem atendimento na agenda hoje — qualifique e agende os ${newLeads7d} lead(s) que entraram nos últimos 7 dias.`;
  }

  if (offDay && isEvening) {
    if (stale > 0) {
      return `Amanhã (ou no próximo dia livre): reative ${stale} lead(s) parado(s) há mais de 7 dias.`;
    }
    if (dueReturns > 0) {
      return `Próximo passo: ${dueReturns} retorno(s) devido(s) — encaixe as reativações no próximo dia sem agenda.`;
    }
    if (actionCount > 0) {
      return `Sobrou ${actionCount} ação(ões) na fila (~R$ ${formatBRL(potential)}) — reserve um bloco amanhã só para isso.`;
    }
    if (newLeads7d === 0) {
      return '0 leads novos nos últimos 7 dias — amanhã foque em captação (redes, indicação e formulário).';
    }
    return `Entraram ${newLeads7d} lead(s) nos últimos 7 dias — amanhã avance pelo menos 3 no funil.`;
  }

  if (stale > 0) {
    return `Você tem ${stale} lead(s) parado(s) há mais de 7 dias — rode uma campanha de reativação ou follow-up WhatsApp hoje.`;
  }
  if (dueReturns > 0) {
    return `Há ${dueReturns} retorno(s) devido(s) no radar — reative esses contatos antes de buscar leads novos.`;
  }
  if (actionCount > 0) {
    return `Há ${actionCount} ação(ões) na fila (~R$ ${formatBRL(potential)} em potencial) — priorize as de maior valor.`;
  }
  if (newLeads7d === 0) {
    return '0 leads novos nos últimos 7 dias — poste nas redes, peça indicação e ative um formulário/campanha de captação.';
  }
  return isEvening
    ? 'Feche a fila restante e prepare 3 follow-ups para amanhã cedo.'
    : 'Proteja a agenda e avance a fila comercial com os leads mais quentes.';
}

function resolveDigestScenario(auto, facts = {}) {
  if (!auto?.scenarios?.length) return null;
  const events = Number(facts.todayEventsCount || 0);
  const salesCount = Number(facts.todaySales?.count || 0);

  if (auto.kind === 'morning_digest') {
    return events > 0 ? 'dia_cheio' : 'dia_vazio';
  }
  if (auto.kind === 'evening_digest') {
    return salesCount > 0 || events > 0 ? 'dia_cheio' : 'dia_vazio';
  }
  return auto.scenarios[0]?.id || null;
}

function getAutomationTemplatesMap(auto, settings) {
  if (!auto.templatesField) {
    const single = settings[auto.templateField] || auto.defaultTemplate;
    return { default: single };
  }

  const stored = settings[auto.templatesField] || {};
  const legacy = settings[auto.templateField] || '';
  const defaults = auto.defaultTemplates || {};
  const map = {};

  for (const scenario of auto.scenarios || []) {
    const id = scenario.id;
    map[id] =
      (stored[id] && String(stored[id]).trim()) ||
      (id === 'dia_cheio' && legacy && String(legacy).trim()) ||
      defaults[id] ||
      auto.defaultTemplate ||
      '';
  }
  return map;
}

function pickAutomationTemplate(auto, settings, scenarioId) {
  if (!auto.templatesField || !scenarioId) {
    return settings[auto.templateField] || auto.defaultTemplate;
  }
  const map = getAutomationTemplatesMap(auto, settings);
  return (
    map[scenarioId] ||
    map.dia_cheio ||
    settings[auto.templateField] ||
    auto.defaultTemplate
  );
}

function validateTemplateText(t) {
  const text = String(t || '').trim();
  if (!text) {
    const err = new Error('Template não pode ser vazio');
    err.statusCode = 400;
    throw err;
  }
  if (text.length > 4000) {
    const err = new Error('Template muito longo');
    err.statusCode = 400;
    throw err;
  }
  return text;
}

function formatTimeSp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: CLINIC_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

async function getOrCreateSettings() {
  let doc = await PlatformWhatsAppSettings.findOne({ key: 'default' });
  if (!doc) {
    doc = await PlatformWhatsAppSettings.create({ key: 'default' });
  }
  return doc;
}

async function aggregateSalesForRange(userObjectId, start, end) {
  const rows = await Sale.aggregate([
    {
      $match: {
        userId: userObjectId,
        createdAt: { $gte: start, $lte: end },
      },
    },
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

async function loadTodayEvents(user) {
  let todayEvents = [];
  let calendarConnected = Boolean(user?.googleCalendarConnected);
  if (!calendarConnected) return { todayEvents, calendarConnected };

  try {
    const calendarId = user.googleCalendarId || 'primary';
    const rawEvents = await getEvents(user._id, {
      calendarId,
      timeMin: startOfDay().toISOString(),
      timeMax: endOfDay().toISOString(),
      maxResults: 50,
    });
    todayEvents = (rawEvents || [])
      .filter((event) => event && !event.isAllDay && event.start)
      .map((event) => ({
        id: event.id || '',
        title: event.title || event.summary || 'Sem título',
        summary: event.summary || event.title || '',
        start: event.start,
        end: event.end,
      }));
  } catch {
    calendarConnected = false;
    todayEvents = [];
  }
  return { todayEvents, calendarConnected };
}

function firstNameFromLabel(label = '') {
  const cleaned = String(label || '')
    .replace(/\s*[|–—-]\s*.*$/, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.split(/\s+/)[0];
}

/**
 * Confirmações = disparos sent da automação de confirmação de agenda da clínica.
 * Pendentes = horários de hoje sem log "sent".
 */
async function loadTodayConfirmationStats(userId, todayEvents = []) {
  const appointable = (todayEvents || []).filter((e) => e.id);
  if (!appointable.length) {
    return {
      confirmados: 'nenhuma confirmação enviada',
      confirmados_nomes: '—',
      confirmados_qtd: '0',
      nao_confirmados: '0',
      confirmacoes_resumo: 'sem horários para envio de confirmação hoje',
      confirmedCount: 0,
      pendingCount: 0,
    };
  }

  const eventIds = appointable.map((e) => e.id);
  const logs = await WhatsAppReminderLog.find({
    userId,
    calendarEventId: { $in: eventIds },
    status: 'sent',
  })
    .select('calendarEventId clientId')
    .lean();

  const sentByEvent = new Map(logs.map((l) => [l.calendarEventId, l]));
  const clientIds = [
    ...new Set(logs.map((l) => (l.clientId ? String(l.clientId) : '')).filter(Boolean)),
  ];
  const clients = clientIds.length
    ? await Client.find({ userId, _id: { $in: clientIds } })
        .select('_id name')
        .lean()
    : [];
  const nameByClientId = new Map(clients.map((c) => [String(c._id), c.name]));

  const confirmedNames = [];
  for (const event of appointable) {
    const log = sentByEvent.get(event.id);
    if (!log) continue;
    const fromClient = log.clientId
      ? nameByClientId.get(String(log.clientId))
      : '';
    const name =
      firstNameFromLabel(fromClient) ||
      firstNameFromLabel(event.title || event.summary) ||
      'Cliente';
    confirmedNames.push(name);
  }

  const pendingCount = appointable.filter((e) => !sentByEvent.has(e.id)).length;
  const confirmedCount = confirmedNames.length;

  const confirmados =
    confirmedCount > 0
      ? `${confirmedCount} (${confirmedNames.join(', ')})`
      : 'nenhuma ainda';

  const confirmacoes_resumo =
    `✅ Confirmações enviadas: ${confirmados} · ⏳ Ainda sem envio: ${pendingCount}`;

  return {
    confirmados,
    confirmados_nomes: confirmedNames.length ? confirmedNames.join(', ') : '—',
    confirmados_qtd: String(confirmedCount),
    nao_confirmados: String(pendingCount),
    confirmacoes_resumo,
    confirmedCount,
    pendingCount,
  };
}

/**
 * Fatos rule-based para digests (sem LLM).
 * @param {string} userId
 * @param {{ mode?: 'daily' | 'weekly' }} [options]
 */
async function loadClinicDigestFacts(userId, { mode = 'daily' } = {}) {
  if (!mongoose.isValidObjectId(userId)) {
    const err = new Error('userId inválido');
    err.statusCode = 400;
    throw err;
  }

  const user = await User.findById(userId)
    .select('name clinic phone googleCalendarConnected googleCalendarId accountType')
    .lean();
  if (!user) {
    const err = new Error('Clínica não encontrada');
    err.statusCode = 404;
    throw err;
  }

  const userObjectId = user._id;
  const todayStart = startOfDay();
  const todayEnd = endOfDay();
  const weekStart = startOfWeekMonday();
  const weekEnd = todayEnd;
  const prevWeekEnd = new Date(weekStart.getTime() - 1);
  const prevWeekStart = startOfWeekMonday(prevWeekEnd);

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [
    eventsResult,
    ruleQueue,
    closingQueue,
    todaySales,
    weekSales,
    prevWeekSales,
    newLeads,
    converted,
    staleLeadsCount,
    newLeadsLast7Days,
  ] = await Promise.all([
    mode === 'daily'
      ? loadTodayEvents(user)
      : Promise.resolve({ todayEvents: [], calendarConnected: false }),
    buildActionQueue(String(userId)).catch(() => ({ items: [], dueReturnsCount: 0 })),
    buildClosingQueue(String(userId), {
      refresh: true,
      runAiRank: false,
    }).catch(() => ({ items: [], count: 0, totalExpectedValue: 0 })),
    mode === 'daily'
      ? aggregateSalesForRange(userObjectId, todayStart, todayEnd)
      : Promise.resolve({ count: 0, netValue: 0, totalValue: 0, clientsCount: 0 }),
    mode === 'weekly'
      ? aggregateSalesForRange(userObjectId, weekStart, weekEnd)
      : Promise.resolve({ count: 0, netValue: 0, totalValue: 0, clientsCount: 0 }),
    mode === 'weekly'
      ? aggregateSalesForRange(userObjectId, prevWeekStart, endOfDay(prevWeekEnd))
      : Promise.resolve({ count: 0, netValue: 0, totalValue: 0, clientsCount: 0 }),
    mode === 'weekly'
      ? Client.countDocuments({
          userId: userObjectId,
          createdAt: { $gte: weekStart, $lte: weekEnd },
        })
      : Promise.resolve(0),
    mode === 'weekly'
      ? Client.countDocuments({
          userId: userObjectId,
          convertedAt: { $gte: weekStart, $lte: weekEnd },
        })
      : Promise.resolve(0),
    mode === 'daily'
      ? Client.countDocuments({
          userId: userObjectId,
          category: 'lead',
          createdAt: { $lt: weekAgo },
          pipelineStage: { $nin: ['won', 'lost'] },
          whatsappOptOut: { $ne: true },
        })
      : Promise.resolve(0),
    mode === 'daily'
      ? Client.countDocuments({
          userId: userObjectId,
          category: 'lead',
          createdAt: { $gte: weekAgo },
          whatsappOptOut: { $ne: true },
        })
      : Promise.resolve(0),
  ]);

  const { todayEvents, calendarConnected } = eventsResult;
  const actionCount = closingQueue.count || ruleQueue.items?.length || 0;
  const dueReturns = ruleQueue.dueReturnsCount || 0;

  let agendaResumo = 'calendário não conectado';
  if (calendarConnected) {
    if (!todayEvents.length) {
      agendaResumo = 'nenhum agendamento hoje';
    } else {
      const lines = todayEvents.slice(0, 5).map((ev) => {
        const t = formatTimeSp(ev.start);
        return t ? `${t} ${ev.title}` : ev.title;
      });
      const more =
        todayEvents.length > 5 ? ` (+${todayEvents.length - 5} mais)` : '';
      agendaResumo = `${todayEvents.length} horário(s): ${lines.join('; ')}${more}`;
    }
  }

  const confirmationStats =
    mode === 'daily'
      ? await loadTodayConfirmationStats(userObjectId, todayEvents)
      : {
          confirmados: '—',
          confirmados_nomes: '—',
          confirmados_qtd: '0',
          nao_confirmados: '0',
          confirmacoes_resumo: '—',
          confirmedCount: 0,
          pendingCount: 0,
        };

  const acoes =
    actionCount > 0
      ? `${actionCount} ação(ões) · ~R$ ${formatBRL(closingQueue.totalExpectedValue || 0)} em potencial`
      : 'nenhuma ação pendente na fila';

  const reativacoes =
    dueReturns > 0
      ? `${dueReturns} retorno(s) devido(s) nos próximos dias`
      : 'nenhum retorno devido no radar';

  const vendas =
    todaySales.count > 0
      ? `${todaySales.count} venda(s)`
      : 'nenhuma venda registrada hoje';

  const faturamento = `R$ ${formatBRL(todaySales.netValue)}`;

  const avgTicket =
    weekSales.count > 0 ? weekSales.netValue / weekSales.count : 0;
  const vsPrev = Math.round((weekSales.netValue - prevWeekSales.netValue) * 100) / 100;
  const dica = buildWeeklyTip({
    newLeads,
    converted,
    weekSales,
    prevWeekSales,
    dueReturns,
    actionCount,
  });

  const vendasSemana =
    weekSales.count > 0
      ? `${weekSales.count} venda(s)`
      : 'nenhuma venda na semana';

  return {
    userId: String(user._id),
    nome: (user.name || user.clinic || 'clínica').split(/\s+/)[0],
    clinic: user.clinic || user.name || '',
    phone: user.phone || '',
    data: formatDateBr(),
    semana: formatWeekRangeLabel(weekStart, weekEnd),
    agenda_resumo: agendaResumo,
    acoes,
    reativacoes,
    vendas,
    faturamento,
    vendas_semana: vendasSemana,
    faturamento_semana: `R$ ${formatBRL(weekSales.netValue)}`,
    ticket_medio: `R$ ${formatBRL(avgTicket)}`,
    leads_novos: String(newLeads),
    convertidos: String(converted),
    vs_semana_anterior: formatSignedBRL(vsPrev),
    dica,
    leads_parados: String(staleLeadsCount),
    confirmados: confirmationStats.confirmados,
    confirmados_nomes: confirmationStats.confirmados_nomes,
    confirmados_qtd: confirmationStats.confirmados_qtd,
    nao_confirmados: confirmationStats.nao_confirmados,
    confirmacoes_resumo: confirmationStats.confirmacoes_resumo,
    staleLeadsCount,
    newLeadsLast7Days,
    closingPotential: closingQueue.totalExpectedValue || 0,
    calendarConnected,
    todayEventsCount: todayEvents.length,
    actionCount,
    dueReturns,
    todaySales,
    weekSales,
    newLeads,
    converted,
    confirmedCount: confirmationStats.confirmedCount,
    pendingConfirmCount: confirmationStats.pendingCount,
  };
}

function attachDigestFocus(facts, auto, scenario = null) {
  if (!facts) return facts;
  if (auto?.factsMode === 'weekly') {
    return { ...facts, foco: facts.dica || '' };
  }
  const resolved =
    scenario || resolveDigestScenario(auto, facts) || null;
  return {
    ...facts,
    cenario: resolved || facts.cenario || '',
    foco: buildDailyFocus(facts, { kind: auto?.kind, scenario: resolved }),
  };
}

function renderDigestTemplate(template, vars = {}) {
  return String(template || '')
    .replace(/\{\{\s*nome\s*\}\}/gi, vars.nome || '')
    .replace(/\{\{\s*data\s*\}\}/gi, vars.data || '')
    .replace(/\{\{\s*semana\s*\}\}/gi, vars.semana || '')
    .replace(/\{\{\s*agenda_resumo\s*\}\}/gi, vars.agenda_resumo || '')
    .replace(/\{\{\s*acoes\s*\}\}/gi, vars.acoes || '')
    .replace(/\{\{\s*ações\s*\}\}/gi, vars.acoes || '')
    .replace(/\{\{\s*reativacoes\s*\}\}/gi, vars.reativacoes || '')
    .replace(/\{\{\s*reativações\s*\}\}/gi, vars.reativacoes || '')
    .replace(/\{\{\s*vendas\s*\}\}/gi, vars.vendas || '')
    .replace(/\{\{\s*faturamento\s*\}\}/gi, vars.faturamento || '')
    .replace(/\{\{\s*vendas_semana\s*\}\}/gi, vars.vendas_semana || '')
    .replace(/\{\{\s*faturamento_semana\s*\}\}/gi, vars.faturamento_semana || '')
    .replace(/\{\{\s*ticket_medio\s*\}\}/gi, vars.ticket_medio || '')
    .replace(/\{\{\s*ticket_médio\s*\}\}/gi, vars.ticket_medio || '')
    .replace(/\{\{\s*leads_novos\s*\}\}/gi, vars.leads_novos || '')
    .replace(/\{\{\s*convertidos\s*\}\}/gi, vars.convertidos || '')
    .replace(/\{\{\s*vs_semana_anterior\s*\}\}/gi, vars.vs_semana_anterior || '')
    .replace(/\{\{\s*leads_parados\s*\}\}/gi, vars.leads_parados || '')
    .replace(/\{\{\s*confirmados\s*\}\}/gi, vars.confirmados || '')
    .replace(/\{\{\s*confirmados_nomes\s*\}\}/gi, vars.confirmados_nomes || '')
    .replace(/\{\{\s*confirmados_qtd\s*\}\}/gi, vars.confirmados_qtd || '')
    .replace(/\{\{\s*nao_confirmados\s*\}\}/gi, vars.nao_confirmados || '')
    .replace(/\{\{\s*não_confirmados\s*\}\}/gi, vars.nao_confirmados || '')
    .replace(/\{\{\s*confirmacoes_resumo\s*\}\}/gi, vars.confirmacoes_resumo || '')
    .replace(/\{\{\s*confirmações_resumo\s*\}\}/gi, vars.confirmacoes_resumo || '')
    .replace(/\{\{\s*foco\s*\}\}/gi, vars.foco || '')
    .replace(/\{\{\s*dica\s*\}\}/gi, vars.dica || vars.foco || '')
    .replace(/\{\{\s*melhoria\s*\}\}/gi, vars.dica || vars.foco || '')
    .replace(/\{\{\s*cenario\s*\}\}/gi, vars.cenario || '');
}

function serializeAutomation(auto, settings) {
  const templates = auto.templatesField
    ? getAutomationTemplatesMap(auto, settings)
    : undefined;
  const template = templates
    ? templates.dia_cheio || templates[Object.keys(templates)[0]] || auto.defaultTemplate
    : settings[auto.templateField] || auto.defaultTemplate;

  const usesMetaMorning =
    auto.id === 'resumo-manha' && isPlatformTyxterPreferred();
  const metaTemplates = usesMetaMorning ? getMorningMetaTemplatesUi() : null;

  // Quando Tyxter/Meta está ativo no manhã, o texto editável local não é o que vai no WhatsApp.
  const metaBodies = metaTemplates?.byScenario || null;
  const displayTemplates = metaBodies
    ? {
        dia_cheio: metaBodies.dia_cheio?.body || '',
        dia_vazio: metaBodies.dia_vazio?.body || '',
      }
    : templates || null;
  const displayTemplate = metaBodies
    ? metaBodies.dia_cheio?.body || template
    : template;

  return {
    id: auto.id,
    kind: auto.kind,
    title: auto.title,
    description: auto.description,
    scheduleLabel: auto.scheduleLabel,
    enabled: Boolean(settings[auto.enabledField]),
    template: displayTemplate,
    defaultTemplate: auto.defaultTemplate,
    scenarios: auto.scenarios || null,
    templates: displayTemplates,
    defaultTemplates: auto.defaultTemplates || null,
    lastRunDateKey: settings[auto.lastRunField] || '',
    deliveryChannel: usesMetaMorning ? 'tyxter' : 'wame',
    metaTemplates: metaTemplates,
    templateEditable: !usesMetaMorning,
  };
}

async function listAutomations() {
  const settings = await getOrCreateSettings();
  return {
    items: AUTOMATIONS.map((a) => serializeAutomation(a, settings)),
  };
}

async function getAutomationDetail(id) {
  const auto = getAutomation(id);
  if (!auto) {
    const err = new Error('Automação não encontrada');
    err.statusCode = 404;
    throw err;
  }
  const settings = await getOrCreateSettings();
  return serializeAutomation(auto, settings);
}

async function updateAutomation(id, { enabled, template, scenario, templates } = {}) {
  const auto = getAutomation(id);
  if (!auto) {
    const err = new Error('Automação não encontrada');
    err.statusCode = 404;
    throw err;
  }
  const settings = await getOrCreateSettings();

  if (typeof enabled === 'boolean') {
    if (enabled && getPlatformInstanceKey() && settings.status !== 'connected') {
      // Allow enable even if temporarily disconnected — cron will skip send.
      // Soft warn only.
    }
    settings[auto.enabledField] = enabled;
  }

  if (templates && typeof templates === 'object' && auto.templatesField) {
    const next = {
      ...(settings[auto.templatesField]?.toObject?.() ||
        settings[auto.templatesField] ||
        {}),
    };
    for (const scenarioDef of auto.scenarios || []) {
      if (templates[scenarioDef.id] != null) {
        next[scenarioDef.id] = validateTemplateText(templates[scenarioDef.id]);
      }
    }
    settings[auto.templatesField] = next;
    if (next.dia_cheio) {
      settings[auto.templateField] = next.dia_cheio;
    }
  } else if (template != null && auto.templatesField && scenario) {
    const text = validateTemplateText(template);
    const allowed = (auto.scenarios || []).some((s) => s.id === scenario);
    if (!allowed) {
      const err = new Error('Cenário inválido');
      err.statusCode = 400;
      throw err;
    }
    const next = {
      ...(settings[auto.templatesField]?.toObject?.() ||
        settings[auto.templatesField] ||
        getAutomationTemplatesMap(auto, settings)),
      [scenario]: text,
    };
    settings[auto.templatesField] = next;
    if (scenario === 'dia_cheio') {
      settings[auto.templateField] = text;
    }
  } else if (template != null) {
    settings[auto.templateField] = validateTemplateText(template);
  }

  await settings.save();
  return serializeAutomation(auto, settings);
}

async function previewAutomation(id, userId, { scenario } = {}) {
  const auto = getAutomation(id);
  if (!auto) {
    const err = new Error('Automação não encontrada');
    err.statusCode = 404;
    throw err;
  }
  const settings = await getOrCreateSettings();
  const factsRaw = await loadClinicDigestFacts(userId, {
    mode: auto.factsMode || 'daily',
  });
  const resolvedScenario =
    scenario || resolveDigestScenario(auto, factsRaw) || null;
  const facts = attachDigestFocus(factsRaw, auto, resolvedScenario);
  const template = pickAutomationTemplate(auto, settings, resolvedScenario);
  return {
    message: renderDigestTemplate(template, facts),
    facts,
    template,
    scenario: resolvedScenario,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function assertPlatformReady() {
  const settings = await getOrCreateSettings();

  if (isPlatformTyxterPreferred()) {
    const ready = await tyxterService.assertPlatformTyxterReady();
    let dirty = false;
    if (settings.status !== 'connected') {
      settings.status = 'connected';
      dirty = true;
    }
    if (ready.connectedPhone && settings.connectedPhone !== ready.connectedPhone) {
      settings.connectedPhone = ready.connectedPhone;
      dirty = true;
    }
    if (dirty) await settings.save();
    return {
      channel: 'tyxter',
      phoneNumberId: ready.phoneNumberId,
      key: null,
      settings,
    };
  }

  const key = getPlatformInstanceKey();
  if (!key) {
    const err = new Error(
      'WhatsApp da plataforma não configurado (TYXTER_PLATFORM_PHONE_NUMBER_ID ou WAME_PLATFORM_INSTANCE_KEY).'
    );
    err.statusCode = 503;
    throw err;
  }
  if (settings.status !== 'connected') {
    // Live check
    try {
      const info = await wame.getInstance(key);
      settings.status = info.status;
      if (info.phone) settings.connectedPhone = info.phone;
      await settings.save();
    } catch {
      // keep
    }
  }
  if (settings.status !== 'connected') {
    const err = new Error('WhatsApp da plataforma desconectado');
    err.statusCode = 409;
    err.code = 'PLATFORM_WHATSAPP_NOT_CONNECTED';
    throw err;
  }
  return { channel: 'wame', key, settings };
}

function usesMorningTyxterTemplate(auto) {
  return auto?.id === 'resumo-manha' && isPlatformTyxterPreferred();
}

async function sendMorningDigestViaTyxter({
  auto,
  user,
  facts,
  scenario,
  toPhone,
}) {
  const templateName = morningTemplateName(scenario);
  const variables = mapMorningTemplateVariables(facts, scenario);
  const preview = Object.entries(variables)
    .map(([k, v]) => `${k}=${v}`)
    .join(' | ');

  await tyxterService.sendPlatformTemplate({
    to: toPhone,
    name: templateName,
    language: TEMPLATE_LANGUAGE,
    variables,
    metadata: {
      gerenciei_kind: auto.kind,
      gerenciei_automation: auto.id,
      gerenciei_scenario: scenario || '',
      gerenciei_user_id: user?._id ? String(user._id) : '',
    },
  });

  return {
    templateName,
    variables,
    text: `[tyxter:${templateName}] ${preview}`,
  };
}

async function sendDigestToClinic({ auto, settings, user, template }) {
  const factsRaw = await loadClinicDigestFacts(user._id, {
    mode: auto.factsMode || 'daily',
  });
  const scenario = resolveDigestScenario(auto, factsRaw);
  const facts = attachDigestFocus(factsRaw, auto, scenario);
  const resolvedTemplate =
    template || pickAutomationTemplate(auto, settings, scenario);

  if (!facts.phone || (!isValidBrazilianPhone(facts.phone) && stripPhoneDigits(facts.phone).length < 10)) {
    await PlatformWhatsAppLog.create({
      kind: auto.kind,
      toPhone: '',
      userId: user._id,
      text: '',
      status: 'skipped',
      error: 'clinic_no_phone',
    });
    return { status: 'skipped', reason: 'no_phone' };
  }

  const toPhoneLog = usesMorningTyxterTemplate(auto)
    ? tyxter.toE164(facts.phone)
    : wame.toInternationalPhone(facts.phone);

  try {
    let message;
    if (usesMorningTyxterTemplate(auto)) {
      const sent = await sendMorningDigestViaTyxter({
        auto,
        user,
        facts,
        scenario,
        toPhone: facts.phone,
      });
      message = sent.text;
    } else {
      message = renderDigestTemplate(resolvedTemplate, facts);
      const instanceKey = getPlatformInstanceKey();
      await wame.sendText(facts.phone, message, instanceKey);
    }

    await PlatformWhatsAppLog.create({
      kind: auto.kind,
      toPhone: toPhoneLog,
      userId: user._id,
      text: message,
      status: 'sent',
      filter: scenario ? { scenario } : null,
    });
    return { status: 'sent', scenario };
  } catch (error) {
    const failedText = usesMorningTyxterTemplate(auto)
      ? `[tyxter:${morningTemplateName(scenario)}] send_failed`
      : renderDigestTemplate(resolvedTemplate, facts);
    await PlatformWhatsAppLog.create({
      kind: auto.kind,
      toPhone: toPhoneLog,
      userId: user._id,
      text: failedText,
      status: 'failed',
      error: error.message || 'send_failed',
      filter: scenario ? { scenario } : null,
    });
    return { status: 'failed', error: error.message, scenario };
  }
}

async function runAutomationBatch(auto, settings) {
  const users = await User.find({
    accountType: 'official',
    phone: { $exists: true, $nin: [null, ''] },
  })
    .select('_id name clinic phone')
    .limit(200)
    .lean();

  const results = { sent: 0, failed: 0, skipped: 0 };

  for (const user of users) {
    const r = await sendDigestToClinic({ auto, settings, user });
    if (r.status === 'sent') results.sent += 1;
    else if (r.status === 'failed') results.failed += 1;
    else results.skipped += 1;
    await sleep(SEGMENT_DELAY_MS);
  }
  return { ...results, recipients: users.length };
}

function isPastSchedule(auto, now = new Date()) {
  const { hour, minute } = clinicHourMinute(now);
  if (hour > auto.hour) return true;
  if (hour < auto.hour) return false;
  return minute >= auto.minute;
}

function matchesScheduleDay(auto, now = new Date()) {
  if (auto.weekday == null) return true;
  return clinicWeekday(now) === auto.weekday;
}

function getAutomationRunKey(auto, now = new Date()) {
  if (auto.cadence === 'weekly') return formatWeekKey(now);
  return formatDateKeyInClinic(now);
}

/** Digests admin: off em produção até PLATFORM_DIGESTS_ENABLED=1 (ou WHATSAPP_LOCAL_CRON em dev). */
function arePlatformDigestsEnabled() {
  const flag = String(process.env.PLATFORM_DIGESTS_ENABLED || '').trim().toLowerCase();
  if (flag === '1' || flag === 'true' || flag === 'yes') return true;
  if (flag === '0' || flag === 'false' || flag === 'no') return false;
  const localCron = String(process.env.WHATSAPP_LOCAL_CRON || '').trim().toLowerCase();
  return localCron === '1' || localCron === 'true' || localCron === 'yes';
}

/**
 * Processa digests da plataforma (idempotente por dia ou por semana).
 */
async function processPlatformDigests(now = new Date()) {
  const dateKey = formatDateKeyInClinic(now);
  if (!arePlatformDigestsEnabled()) {
    return {
      dateKey,
      ran: [],
      skipped: true,
      reason: 'platform_digests_disabled',
    };
  }

  const settings = await getOrCreateSettings();
  const ran = [];

  for (const auto of AUTOMATIONS) {
    if (!settings[auto.enabledField]) continue;
    if (!matchesScheduleDay(auto, now)) continue;
    const runKey = getAutomationRunKey(auto, now);
    if (settings[auto.lastRunField] === runKey) continue;
    if (!isPastSchedule(auto, now)) continue;

    try {
      await assertPlatformReady();
    } catch (error) {
      ran.push({
        id: auto.id,
        skipped: true,
        reason: error.message || 'platform_not_ready',
      });
      continue;
    }

    // Mark run before sending to avoid double-fire on overlap
    settings[auto.lastRunField] = runKey;
    await settings.save();

    const batch = await runAutomationBatch(auto, settings);
    ran.push({ id: auto.id, runKey, ...batch });
  }

  return { dateKey, ran };
}

async function listAutomationLogs(id, { limit = 40 } = {}) {
  const auto = getAutomation(id);
  if (!auto) {
    const err = new Error('Automação não encontrada');
    err.statusCode = 404;
    throw err;
  }
  const lim = Math.min(Math.max(Number(limit) || 40, 1), 100);
  const items = await PlatformWhatsAppLog.find({ kind: auto.kind })
    .sort({ createdAt: -1 })
    .limit(lim)
    .lean();
  return {
    items: items.map((doc) => ({
      id: String(doc._id),
      kind: doc.kind,
      toPhone: doc.toPhone,
      userId: doc.userId ? String(doc.userId) : null,
      text: doc.text,
      status: doc.status,
      error: doc.error || '',
      createdAt: doc.createdAt,
    })),
  };
}

/**
 * Gera mensagem WhatsApp polida com IA (Gemini), usando o draft + contexto da automação.
 * Não dispara envio — só reescreve o texto do template.
 */
async function generateMessageWithAi({ id, template, sampleUserId, scenario } = {}) {
  const auto = getAutomation(id);
  if (!auto) {
    const err = new Error('Automação não encontrada');
    err.statusCode = 404;
    throw err;
  }

  const apiKey = String(
    process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
  ).trim();
  if (!apiKey) {
    const err = new Error(
      'IA não configurada (GEMINI_API_KEY ou GOOGLE_API_KEY no backend)',
    );
    err.statusCode = 503;
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  const settings = await getOrCreateSettings();
  const draft =
    String(template || '').trim() ||
    pickAutomationTemplate(auto, settings, scenario || 'dia_cheio') ||
    auto.defaultTemplate;

  let sampleFacts = null;
  if (sampleUserId) {
    try {
      const raw = await loadClinicDigestFacts(sampleUserId, {
        mode: auto.factsMode || 'daily',
      });
      sampleFacts = attachDigestFocus(raw, auto);
    } catch {
      sampleFacts = null;
    }
  }

  const scenarioHint = scenario
    ? `Cenário deste rascunho: ${scenario}.`
    : auto.scenarios?.length
      ? 'Esta automação tem cenários dia_cheio e dia_vazio — preserve o tom do rascunho.'
      : '';

  const contextBlock = sampleFacts
    ? `Exemplo de fatos reais de uma clínica (para você entender o tom; mantenha os tokens {{…}} no texto final):
- nome: ${sampleFacts.nome}
- data: ${sampleFacts.data}
- semana: ${sampleFacts.semana}
- agenda_resumo: ${sampleFacts.agenda_resumo}
- acoes: ${sampleFacts.acoes}
- reativacoes: ${sampleFacts.reativacoes}
- vendas: ${sampleFacts.vendas}
- faturamento: ${sampleFacts.faturamento}
- leads_parados: ${sampleFacts.leads_parados}
- confirmacoes_resumo: ${sampleFacts.confirmacoes_resumo}
- confirmados: ${sampleFacts.confirmados}
- nao_confirmados: ${sampleFacts.nao_confirmados}
- foco: ${sampleFacts.foco}
- vendas_semana: ${sampleFacts.vendas_semana}
- faturamento_semana: ${sampleFacts.faturamento_semana}
- ticket_medio: ${sampleFacts.ticket_medio}
- leads_novos: ${sampleFacts.leads_novos}
- convertidos: ${sampleFacts.convertidos}
- vs_semana_anterior: ${sampleFacts.vs_semana_anterior}
- dica: ${sampleFacts.dica}`
    : `Tokens disponíveis: {{nome}}, {{data}}, {{semana}}, {{agenda_resumo}}, {{confirmacoes_resumo}}, {{confirmados}}, {{confirmados_nomes}}, {{nao_confirmados}}, {{acoes}}, {{reativacoes}}, {{vendas}}, {{faturamento}}, {{leads_parados}}, {{foco}}, {{vendas_semana}}, {{faturamento_semana}}, {{ticket_medio}}, {{leads_novos}}, {{convertidos}}, {{vs_semana_anterior}}, {{dica}}.`;

  const prompt = `Você escreve mensagens curtas de WhatsApp da Gerenciei (SaaS) para donas de clínicas de estética.

Automação: ${auto.title}
Quando dispara: ${auto.description}
${scenarioHint}

Regras:
- Tom humano, claro, motivador, sem enrolação.
- Português do Brasil.
- Pode usar emojis com moderação.
- PRESERVE os placeholders no formato {{token}} quando fizer sentido (não invente tokens novos).
- Não invente números — use só os tokens.
- Responda APENAS com o texto da mensagem, sem aspas nem markdown.

Contexto:
${contextBlock}

Rascunho atual da mensagem (melhore / reescreva):
---
${draft}
---`;

  const model = String(process.env.GEMINI_TEXT_MODEL || 'gemini-2.0-flash').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 800,
      },
    }),
    signal: AbortSignal.timeout(30_000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      data?.error?.message || `Gemini HTTP ${res.status}`;
    const err = new Error(msg);
    err.statusCode = 502;
    err.code = 'AI_GENERATE_FAILED';
    throw err;
  }

  const text =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  const cleaned = String(text).trim().replace(/^```[\s\S]*?\n/, '').replace(/```$/, '').trim();
  if (!cleaned) {
    const err = new Error('IA não retornou texto');
    err.statusCode = 502;
    throw err;
  }

  return { message: cleaned, model };
}

function sampleFactsForTest(auto) {
  const base = {
    nome: 'Maria',
    data: formatDateBr(),
    semana: formatWeekRangeLabel(startOfWeekMonday(), endOfDay()),
    agenda_resumo: '3 horários: 10:00 Ana; 14:00 Paula; 16:30 Carla',
    acoes: '4 ações · ~R$ 1.200,00 em potencial',
    reativacoes: '2 retornos devidos nos próximos dias',
    vendas: '2 vendas',
    faturamento: 'R$ 850,00',
    vendas_semana: '8 vendas',
    faturamento_semana: 'R$ 4.320,00',
    ticket_medio: 'R$ 540,00',
    leads_novos: '12',
    convertidos: '3',
    vs_semana_anterior: '+R$ 480,00',
    dica: 'Priorize qualificação e fechamento dos leads que entraram esta semana.',
    leads_parados: '7',
    confirmados: '2 (Ana, Paula)',
    confirmados_nomes: 'Ana, Paula',
    confirmados_qtd: '2',
    nao_confirmados: '1',
    confirmacoes_resumo:
      '✅ Confirmações enviadas: 2 (Ana, Paula) · ⏳ Ainda sem envio: 1',
    staleLeadsCount: 7,
    newLeadsLast7Days: 2,
    closingPotential: 1200,
    todayEventsCount: 3,
    actionCount: 4,
    dueReturns: 2,
    todaySales: { count: 2, netValue: 850 },
  };
  return attachDigestFocus(base, auto);
}

async function testAutomationSend(id, { phone, userId, scenario } = {}) {
  const auto = getAutomation(id);
  if (!auto) {
    const err = new Error('Automação não encontrada');
    err.statusCode = 404;
    throw err;
  }
  const ready = await assertPlatformReady();
  const settings = await getOrCreateSettings();

  let factsRaw;
  if (userId) {
    factsRaw = await loadClinicDigestFacts(userId, {
      mode: auto.factsMode || 'daily',
    });
  } else {
    factsRaw = sampleFactsForTest(auto);
  }

  const resolvedScenario =
    scenario || resolveDigestScenario(auto, factsRaw) || null;
  const facts = attachDigestFocus(factsRaw, auto, resolvedScenario);
  const template = pickAutomationTemplate(auto, settings, resolvedScenario);

  const target = phone || facts.phone;
  if (!target) {
    const err = new Error('Informe um telefone para o teste');
    err.statusCode = 400;
    throw err;
  }

  if (usesMorningTyxterTemplate(auto)) {
    const sent = await sendMorningDigestViaTyxter({
      auto,
      user: userId ? { _id: userId } : null,
      facts,
      scenario: resolvedScenario || 'dia_cheio',
      toPhone: target,
    });
    const to = tyxter.toE164(target);
    await PlatformWhatsAppLog.create({
      kind: auto.kind,
      toPhone: to,
      userId: userId || null,
      text: sent.text,
      status: 'sent',
      filter: resolvedScenario ? { scenario: resolvedScenario } : null,
    });
    return {
      ok: true,
      to,
      message: sent.text,
      scenario: resolvedScenario,
      channel: 'tyxter',
      templateName: sent.templateName,
      variables: sent.variables,
    };
  }

  const message = renderDigestTemplate(template, facts);
  await wame.sendText(target, message, ready.key);
  await PlatformWhatsAppLog.create({
    kind: auto.kind,
    toPhone: wame.toInternationalPhone(target),
    userId: userId || null,
    text: message,
    status: 'sent',
    filter: resolvedScenario ? { scenario: resolvedScenario } : null,
  });
  return {
    ok: true,
    to: wame.toInternationalPhone(target),
    message,
    scenario: resolvedScenario,
    channel: 'wame',
  };
}

module.exports = {
  AUTOMATIONS,
  getAutomation,
  listAutomations,
  getAutomationDetail,
  updateAutomation,
  previewAutomation,
  processPlatformDigests,
  listAutomationLogs,
  generateMessageWithAi,
  testAutomationSend,
  loadClinicDigestFacts,
  renderDigestTemplate,
  resolveDigestScenario,
  buildDailyFocus,
  DEFAULT_MORNING_TEMPLATE,
  DEFAULT_EVENING_TEMPLATE,
  DEFAULT_WEEKLY_TEMPLATE,
};
