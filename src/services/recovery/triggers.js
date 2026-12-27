/**
 * Regras dos gatilhos de recuperação de vendas.
 *
 * Funções puras: recebem os dados já carregados (clientes, vendas,
 * procedimentos, atividades, simulações, faltas, leads de iscas) e devolvem
 * candidatos. Nada aqui acessa o banco, para poder ser testado isoladamente.
 */
const { TRIGGERS } = require('./catalog');

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_RETURN_DAYS = 90;
const DEFAULT_PRODUCT_DAYS = 60;

const RULES = {
  returnUpcomingDays: 14, // retorno que vence nos próximos N dias já aparece
  returnMaxOverdueDays: 180, // depois disso a pessoa é "inativa", não "retorno"
  productUpcomingDays: 7,
  productMaxOverdueDays: 90,
  simulationMinDays: 2,
  simulationMaxDays: 120,
  proposalStalledDays: 3,
  followupMaxOverdueDays: 60,
  noShowMaxDays: 60,
  formFollowupMaxDays: 30,
  magnetLeadMaxDays: 60,
  staleLeadDays: 7,
  staleLeadMaxDays: 365,
  lostRetryDays: 60,
  oneVisitMinDays: 45,
  oneVisitMaxDays: 365,
  inactiveDays: 90,
  inactiveMaxDays: 730,
  nextProcedureMinDays: 30,
  nextProcedureMaxDays: 90,
  referralMinDays: 7,
  referralMaxDays: 30,
  birthdayWindowDays: 7,
};

/** Atividades que contam como "alguém da clínica falou com a pessoa". */
const CONTACT_TYPES = new Set(['contact', 'note', 'whatsapp_inbound', 'action_outcome', 'objection']);

const STAGE_LABELS = {
  proposal: 'proposta',
  negotiation: 'negociação',
};

const MAGNET_LABELS = {
  ebook: 'ebook',
  quiz: 'quiz',
  checklist: 'checklist',
  diy: 'tutorial',
  diagnosis: 'diagnóstico',
  calculator: 'calculadora',
  evaluation: 'avaliação online',
  game: 'jogo',
};

function normalize(value = '') {
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function toTime(date) {
  if (!date) return null;
  const t = new Date(date).getTime();
  return Number.isNaN(t) ? null : t;
}

function daysBetween(fromDate, now) {
  const t = toTime(fromDate);
  if (t == null) return null;
  return Math.floor((now - t) / DAY_MS);
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function formatDay(date) {
  const d = new Date(date);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Índices por cliente usados por várias regras.
 * `sales` deve vir ordenado do mais recente para o mais antigo.
 */
function buildIndexes({ sales = [], procedures = [], activities = new Map() }) {
  const procedureById = new Map();
  const procedureByName = new Map();
  for (const p of procedures) {
    procedureById.set(String(p._id), p);
    procedureByName.set(normalize(p.name), p);
  }

  const salesByClient = new Map();
  for (const sale of sales) {
    const id = sale.clientId ? String(sale.clientId) : null;
    if (!id) continue;
    if (!salesByClient.has(id)) salesByClient.set(id, []);
    salesByClient.get(id).push(sale);
  }

  function resolveProcedure(item) {
    if (item.procedureId) {
      const byId = procedureById.get(String(item.procedureId));
      if (byId) return byId;
    }
    return procedureByName.get(normalize(item.procedureName)) || null;
  }

  function lastContactAt(clientId) {
    const act = activities.get(clientId);
    if (!act?.types?.length) return null;
    let best = null;
    for (const t of act.types) {
      if (!CONTACT_TYPES.has(t.type)) continue;
      const time = toTime(t.createdAt);
      if (time != null && (best == null || time > best)) best = time;
    }
    return best;
  }

  function hasContactAfter(clientId, date) {
    const after = toTime(date);
    const last = lastContactAt(clientId);
    return last != null && after != null && last > after;
  }

  function hasSaleAfter(clientId, date) {
    const after = toTime(date);
    const list = salesByClient.get(clientId) || [];
    return list.some((s) => toTime(s.createdAt) > after);
  }

  /** Último "toque" na pessoa: atividade, venda ou criação do cadastro. */
  function lastTouchAt(client) {
    const id = String(client._id);
    const times = [
      toTime(activities.get(id)?.lastActivityAt),
      toTime((salesByClient.get(id) || [])[0]?.createdAt),
      toTime(client.createdAt),
    ].filter((t) => t != null);
    return times.length ? Math.max(...times) : null;
  }

  return {
    procedureById,
    procedureByName,
    salesByClient,
    resolveProcedure,
    lastContactAt,
    hasContactAfter,
    hasSaleAfter,
    lastTouchAt,
  };
}

function baseItem(client, trigger, extra = {}) {
  return {
    clientId: String(client._id),
    name: client.name || 'Cliente',
    phone: client.phone || '',
    trigger,
    category: TRIGGERS[trigger].category,
    priority: TRIGGERS[trigger].priority,
    ...extra,
  };
}

/* ---------------- regras ---------------- */

/**
 * Retorno do procedimento e produto acabando: para cada cliente, a última
 * compra de cada procedimento + prazo de retorno do cadastro.
 */
function returnCandidates(client, idx, now, { products }) {
  const id = String(client._id);
  const sales = idx.salesByClient.get(id) || [];
  const seen = new Set();
  const due = [];

  for (const sale of sales) {
    for (const item of sale.items || []) {
      // Só procedimentos do catálogo geram retorno: um nome solto na venda
      // não tem prazo conhecido.
      const proc = idx.resolveProcedure(item);
      if (!proc) continue;
      const isProduct = proc.category === 'produto';
      if (isProduct !== products) continue;
      const key = String(proc._id);
      if (seen.has(key)) continue;
      seen.add(key);

      const fallback = products ? DEFAULT_PRODUCT_DAYS : DEFAULT_RETURN_DAYS;
      const configured = proc.returnAfterDays > 0;
      const returnAfterDays = configured ? proc.returnAfterDays : fallback;
      const doneDays = daysBetween(sale.createdAt, now);
      const daysToDue = returnAfterDays - doneDays; // >0 = vence em N dias; <0 = atrasado
      const upcomingWindow = products ? RULES.productUpcomingDays : RULES.returnUpcomingDays;
      const maxOverdue = products ? RULES.productMaxOverdueDays : RULES.returnMaxOverdueDays;
      if (daysToDue > upcomingWindow || -daysToDue > maxOverdue) continue;

      due.push({
        procedureName: proc.name || item.procedureName,
        procedureId: String(proc._id),
        procedureValue: proc.value || item.unitValue || 0,
        returnAfterDays,
        configured,
        doneDays,
        daysToDue,
        saleAt: sale.createdAt,
      });
    }
  }
  if (!due.length) return [];

  // Um item por pessoa: o retorno mais atrasado; os outros viram "também".
  due.sort((a, b) => a.daysToDue - b.daysToDue);
  const main = due[0];
  const overdue = main.daysToDue <= 0;
  const trigger = products ? 'homecare_refill' : 'due_return';
  const verb = products ? 'Comprou' : 'Último';
  const detail = overdue
    ? `${verb} ${main.procedureName} há ${main.doneDays} dias (${main.configured ? 'ideal' : 'prazo padrão'}: ${main.returnAfterDays})`
    : `${main.procedureName} vence em ${plural(main.daysToDue, 'dia', 'dias')} (feito há ${main.doneDays} dias)`;

  return [
    baseItem(client, trigger, {
      priority: overdue ? TRIGGERS[trigger].priority : TRIGGERS[trigger].priority - 25,
      detail,
      group: main.procedureName,
      status: overdue ? 'overdue' : 'upcoming',
      procedureName: main.procedureName,
      procedureId: main.procedureId,
      procedureValue: main.procedureValue,
      daysSince: main.doneDays,
      dueDate: new Date(toTime(main.saleAt) + main.returnAfterDays * DAY_MS).toISOString(),
      also: due.slice(1, 4).map((d) => d.procedureName),
    }),
  ];
}

function simulationCandidate(client, idx, now, simulationsByClient) {
  const id = String(client._id);
  const list = simulationsByClient.get(id) || [];
  for (const sim of list) {
    if (sim.saleCompleted) continue;
    const days = daysBetween(sim.date, now);
    if (days == null || days < RULES.simulationMinDays || days > RULES.simulationMaxDays) continue;
    if (idx.hasSaleAfter(id, sim.date)) continue;
    const proc = sim.procedureId ? idx.procedureById.get(String(sim.procedureId)) : null;
    return baseItem(client, 'simulation_open', {
      detail: `Simulação de ${sim.procedure} há ${plural(days, 'dia', 'dias')}, sem venda`,
      procedureName: sim.procedure,
      procedureValue: proc?.value || 0,
      daysSince: days,
    });
  }
  return null;
}

function proposalCandidate(client, idx, now) {
  if (!['proposal', 'negotiation'].includes(client.pipelineStage)) return null;
  const lastTouch = idx.lastTouchAt(client);
  const days = lastTouch == null ? null : Math.floor((now - lastTouch) / DAY_MS);
  if (days == null || days < RULES.proposalStalledDays) return null;
  return baseItem(client, 'proposal_stalled', {
    detail: `Em ${STAGE_LABELS[client.pipelineStage]} há ${days} dias sem contato`,
    daysSince: days,
  });
}

function followupCandidate(client, idx, now) {
  const at = toTime(client.nextFollowUpAt);
  if (at == null || at > now) return null;
  const overdue = Math.floor((now - at) / DAY_MS);
  if (overdue > RULES.followupMaxOverdueDays) return null;
  if (idx.hasContactAfter(String(client._id), client.nextFollowUpAt)) return null;
  return baseItem(client, 'followup_due', {
    detail: `Retorno combinado para ${formatDay(client.nextFollowUpAt)}${overdue > 0 ? ` (${plural(overdue, 'dia', 'dias')} atrás)` : ' (hoje)'}`,
    daysSince: overdue,
    dueDate: new Date(at).toISOString(),
  });
}

function noShowCandidate(client, idx, now, noShowsByClient) {
  const id = String(client._id);
  const list = noShowsByClient.get(id) || [];
  for (const ns of list) {
    const days = daysBetween(ns.eventStart, now);
    if (days == null || days < 0 || days > RULES.noShowMaxDays) continue;
    if (idx.hasSaleAfter(id, ns.eventStart)) continue;
    if (idx.hasContactAfter(id, ns.markedAt || ns.eventStart)) continue;
    const title = ns.eventTitle ? ` (${ns.eventTitle})` : '';
    return baseItem(client, 'no_show', {
      detail: `Faltou em ${formatDay(ns.eventStart)}${title}${ns.followUpStatus === 'sent' ? ' · lembrete automático já enviado' : ''}`,
      daysSince: days,
    });
  }
  return null;
}

function formFollowupCandidate(client, idx, now, activities) {
  const id = String(client._id);
  const act = activities.get(id);
  if (!act?.types?.length) return null;
  let latestForm = null;
  for (const t of act.types) {
    if (t.type !== 'form_response') continue;
    const time = toTime(t.createdAt);
    if (time != null && (latestForm == null || time > latestForm)) latestForm = time;
  }
  if (latestForm == null) return null;
  const days = Math.floor((now - latestForm) / DAY_MS);
  if (days > RULES.formFollowupMaxDays) return null;
  if (idx.hasContactAfter(id, latestForm)) return null;
  return baseItem(client, 'form_followup', {
    detail: days === 0
      ? 'Respondeu o formulário hoje, sem retorno'
      : `Respondeu o formulário há ${plural(days, 'dia', 'dias')}, sem retorno`,
    daysSince: days,
  });
}

function magnetLeadCandidate(client, idx, now, magnetByClient) {
  if (client.category === 'cliente') return null;
  const id = String(client._id);
  const lead = magnetByClient.get(id);
  if (!lead) return null;
  const days = daysBetween(lead.createdAt, now);
  if (days == null || days > RULES.magnetLeadMaxDays) return null;
  if (idx.hasContactAfter(id, lead.createdAt)) return null;
  if ((idx.salesByClient.get(id) || []).length) return null;
  const kind = MAGNET_LABELS[lead.leadMagnetType] || 'isca';
  const title = lead.campaignTitle ? ` "${lead.campaignTitle}"` : '';
  return baseItem(client, 'magnet_lead', {
    detail: `Veio pelo ${kind}${title} há ${plural(days, 'dia', 'dias')}, sem contato`,
    daysSince: days,
  });
}

function staleLeadCandidate(client, idx, now) {
  if (client.category !== 'lead' || client.pipelineStage === 'lost') return null;
  const lastTouch = idx.lastTouchAt(client);
  if (lastTouch == null) return null;
  const days = Math.floor((now - lastTouch) / DAY_MS);
  if (days < RULES.staleLeadDays || days > RULES.staleLeadMaxDays) return null;
  return baseItem(client, 'stale_lead', {
    detail: `Lead sem contato há ${days} dias`,
    daysSince: days,
  });
}

function lostRetryCandidate(client, idx, now) {
  if (client.pipelineStage !== 'lost') return null;
  const lastTouch = idx.lastTouchAt(client);
  if (lastTouch == null) return null;
  const days = Math.floor((now - lastTouch) / DAY_MS);
  if (days < RULES.lostRetryDays) return null;
  const reason = client.lostReason ? ` (motivo: ${client.lostReason})` : '';
  return baseItem(client, 'lost_retry', {
    detail: `Perdida${reason} · sem contato há ${days} dias`,
    daysSince: days,
  });
}

function lapsedCandidate(client, idx, now) {
  const id = String(client._id);
  const sales = idx.salesByClient.get(id) || [];
  if (!sales.length) return null;
  const last = sales[0];
  const days = daysBetween(last.createdAt, now);
  const lastProc = (last.items || [])[0]?.procedureName || null;

  if (sales.length === 1) {
    if (days < RULES.oneVisitMinDays || days > RULES.oneVisitMaxDays) return null;
    return baseItem(client, 'one_visit', {
      detail: `Veio uma vez${lastProc ? ` (${lastProc})` : ''} há ${days} dias e não voltou`,
      procedureName: lastProc,
      daysSince: days,
    });
  }

  if (days < RULES.inactiveDays || days > RULES.inactiveMaxDays) return null;
  return baseItem(client, 'inactive', {
    detail: `Sem comprar há ${days} dias · cliente de ${sales.length} compras${lastProc ? ` · última: ${lastProc}` : ''}`,
    group: days >= 180 ? '180+ dias' : '90 a 180 dias',
    procedureName: lastProc,
    daysSince: days,
  });
}

/** Mesma trava de segurança da fila antiga: nada na região de micro em cicatrização. */
function microRegion(name = '') {
  const value = normalize(name);
  if (!value.includes('micro')) return null;
  if (/labial|labio|boca/.test(value)) return 'labial';
  if (/sobrancel|brow/.test(value)) return 'sobrancelha';
  return 'generica';
}

function procedureRegion(name = '') {
  const value = normalize(name);
  if (/labial|labio|boca/.test(value)) return 'labial';
  if (/sobrancel|brow|design|henna/.test(value)) return 'sobrancelha';
  return null;
}

function unsafeAfter(lastName, candidateName) {
  const region = microRegion(lastName);
  if (!region) return false;
  if (region === 'generica') {
    return Boolean(procedureRegion(candidateName)) || normalize(candidateName).includes('micro');
  }
  return procedureRegion(candidateName) === region;
}

function nextProcedureCandidate(client, idx, now) {
  const id = String(client._id);
  const sales = idx.salesByClient.get(id) || [];
  if (!sales.length) return null;
  const last = sales[0];
  const days = daysBetween(last.createdAt, now);
  if (days < RULES.nextProcedureMinDays || days > RULES.nextProcedureMaxDays) return null;

  const bought = new Set();
  for (const s of sales) {
    for (const item of s.items || []) {
      const proc = idx.resolveProcedure(item);
      bought.add(proc ? String(proc._id) : normalize(item.procedureName));
    }
  }

  for (const item of last.items || []) {
    const proc = idx.resolveProcedure(item);
    if (!proc?.compatibleWith?.length) continue;
    for (const ref of proc.compatibleWith) {
      const target = idx.procedureById.get(String(ref)) || idx.procedureByName.get(normalize(ref));
      if (!target || target.category === 'produto') continue;
      if (bought.has(String(target._id))) continue;
      if (unsafeAfter(proc.name, target.name)) continue;
      return baseItem(client, 'next_procedure', {
        detail: `Fez ${proc.name} há ${days} dias; ${target.name} combina`,
        procedureName: target.name,
        procedureId: String(target._id),
        procedureValue: target.value || 0,
        daysSince: days,
      });
    }
  }
  return null;
}

function referralCandidate(client, idx, now) {
  const id = String(client._id);
  const last = (idx.salesByClient.get(id) || [])[0];
  if (!last) return null;
  const days = daysBetween(last.createdAt, now);
  if (days < RULES.referralMinDays || days > RULES.referralMaxDays) return null;
  const proc = (last.items || [])[0]?.procedureName;
  return baseItem(client, 'ask_referral', {
    detail: `Fez ${proc || 'um procedimento'} há ${days} dias: bom momento para pedir indicação`,
    procedureName: proc || null,
    daysSince: days,
  });
}

function birthdayCandidate(client, now) {
  if (!client.birthDate) return null;
  const birth = new Date(client.birthDate);
  if (Number.isNaN(birth.getTime())) return null;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  // Data de nascimento é guardada à meia-noite UTC; usar mês/dia UTC evita
  // que vire o dia anterior em fusos negativos (Brasil).
  let next = new Date(today.getFullYear(), birth.getUTCMonth(), birth.getUTCDate());
  if (next < today) next = new Date(today.getFullYear() + 1, birth.getUTCMonth(), birth.getUTCDate());
  const inDays = Math.round((next - today) / DAY_MS);
  if (inDays > RULES.birthdayWindowDays) return null;
  return baseItem(client, 'birthday', {
    detail: inDays === 0
      ? 'Faz aniversário hoje'
      : `Faz aniversário em ${formatDay(next)} (em ${plural(inDays, 'dia', 'dias')})`,
    daysSince: null,
    dueDate: next.toISOString(),
  });
}

/* ---------------- orquestração ---------------- */

function groupBy(list, keyFn) {
  const map = new Map();
  for (const item of list) {
    const key = keyFn(item);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

/**
 * Calcula todos os candidatos, um por pessoa (o motivo de maior prioridade).
 * Os outros motivos da mesma pessoa vão em `otherTriggers`.
 */
function computeRecoveryCandidates(data, { now = Date.now() } = {}) {
  const {
    clients = [],
    activities = new Map(),
    simulations = [],
    noShows = [],
    campaignLeads = [],
  } = data;
  const idx = buildIndexes(data);

  const simulationsByClient = groupBy(
    [...simulations].sort((a, b) => toTime(b.date) - toTime(a.date)),
    (s) => (s.clientId ? String(s.clientId) : null)
  );
  const noShowsByClient = groupBy(
    [...noShows].sort((a, b) => toTime(b.eventStart) - toTime(a.eventStart)),
    (n) => (n.clientId ? String(n.clientId) : null)
  );
  const magnetByClient = new Map();
  for (const lead of [...campaignLeads].sort((a, b) => toTime(b.createdAt) - toTime(a.createdAt))) {
    const id = lead.clientId ? String(lead.clientId) : null;
    if (id && !magnetByClient.has(id)) magnetByClient.set(id, lead);
  }

  const result = [];
  for (const client of clients) {
    if (client.whatsappOptOut) continue;
    const found = [
      ...returnCandidates(client, idx, now, { products: false }),
      ...returnCandidates(client, idx, now, { products: true }),
      simulationCandidate(client, idx, now, simulationsByClient),
      proposalCandidate(client, idx, now),
      followupCandidate(client, idx, now),
      noShowCandidate(client, idx, now, noShowsByClient),
      formFollowupCandidate(client, idx, now, activities),
      magnetLeadCandidate(client, idx, now, magnetByClient),
      staleLeadCandidate(client, idx, now),
      lostRetryCandidate(client, idx, now),
      lapsedCandidate(client, idx, now),
      nextProcedureCandidate(client, idx, now),
      referralCandidate(client, idx, now),
      birthdayCandidate(client, now),
    ].filter(Boolean);
    if (!found.length) continue;

    found.sort((a, b) => b.priority - a.priority);
    const [main, ...rest] = found;
    const lastSale = (idx.salesByClient.get(String(client._id)) || [])[0];
    result.push({
      ...main,
      otherTriggers: rest.map((r) => r.trigger),
      lastVisitAt: lastSale?.createdAt || null,
      lastProcedures: (lastSale?.items || []).map((i) => i.procedureName).filter(Boolean).slice(0, 3),
    });
  }

  result.sort((a, b) => b.priority - a.priority);
  return result;
}

module.exports = {
  RULES,
  DEFAULT_RETURN_DAYS,
  CONTACT_TYPES,
  computeRecoveryCandidates,
  normalize,
};
