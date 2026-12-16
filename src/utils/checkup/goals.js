/**
 * Metas de faturamento do Check-up (funções puras).
 *
 * Só a meta anual e os meses ajustados à mão são gravados. Daqui sai todo o
 * resto: meta de cada mês (pela sazonalidade do ano anterior), meta de cada dia
 * (pelo peso do dia da semana) e, somando os dias, as metas de semana,
 * quinzena, trimestre e semestre. Datas são chaves `YYYY-MM-DD` no fuso de SP.
 */

const { round1, round2, sum } = require('./math');
const { MONTH_LABELS, SP_OFFSET_MS } = require('../checkupPeriod');

const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MIN_MONTHS_FOR_SEASONALITY = 6;
const ON_PACE_TOLERANCE = 0.05;

function badRequest(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

const pad = (n) => String(n).padStart(2, '0');

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dateKey(year, month, day) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function monthKey(year, month) {
  return `${year}-${pad(month)}`;
}

/** 0 = domingo … 6 = sábado. */
function dayOfWeek(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function shiftDateKey(key, days) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function shortDate(key) {
  const [, m, d] = key.split('-');
  return `${d}/${m}`;
}

/** Todos os dias do ano, em ordem. */
function yearDateKeys(year) {
  const keys = [];
  for (let m = 1; m <= 12; m += 1) {
    for (let d = 1; d <= daysInMonth(year, m); d += 1) keys.push(dateKey(year, m, d));
  }
  return keys;
}

/**
 * Pesos dos 12 meses a partir do faturamento do ano anterior.
 * Com menos de 6 meses com venda, divide por igual. Meses sem venda recebem a
 * média dos que tiveram, para não ganharem meta zero.
 */
function seasonalWeights(prevYearByMonth) {
  const values = Array.from({ length: 12 }, (_, i) => Math.max(0, Number(prevYearByMonth?.[i]) || 0));
  const present = values.filter((v) => v > 0);
  if (present.length < MIN_MONTHS_FOR_SEASONALITY) {
    return { weights: Array(12).fill(1 / 12), source: 'igual' };
  }
  const avg = sum(present) / present.length;
  const filled = values.map((v) => (v > 0 ? v : avg));
  const total = sum(filled);
  return { weights: filled.map((v) => v / total), source: 'sazonal' };
}

/**
 * Peso de cada dia da semana (0 = domingo) pelo faturamento histórico.
 * Sem histórico, todos os dias pesam igual. Dia sem venda (clínica fechada)
 * fica com peso 0 e não recebe meta.
 */
function weekdayWeights(revenueByWeekday) {
  const values = Array.from({ length: 7 }, (_, i) => Math.max(0, Number(revenueByWeekday?.[i]) || 0));
  const total = sum(values);
  if (total <= 0) return Array(7).fill(1);
  return values.map((v) => (v / total) * 7);
}

/**
 * Distribui a meta anual pelos meses. Meses em `overrides` ({'2026-03': 40000})
 * ficam fixos; o restante vai para os demais, proporcional aos pesos.
 * @returns {Array<{ month: string, meta: number, locked: boolean }>}
 */
function distributeAnnual(year, annualTarget, weights, overrides = {}) {
  const annual = round2(annualTarget);
  if (!(annual > 0)) throw badRequest('Informe uma meta anual maior que zero.');

  const months = Array.from({ length: 12 }, (_, i) => monthKey(year, i + 1));
  const locked = months.map((m) => Object.prototype.hasOwnProperty.call(overrides || {}, m));
  const lockedSum = round2(sum(months.map((m, i) => (locked[i] ? overrides[m] : 0))));
  const free = months.map((_, i) => i).filter((i) => !locked[i]);

  if (lockedSum > annual + 0.005) {
    throw badRequest('A soma dos meses ajustados passa da meta anual.');
  }
  if (!free.length && Math.abs(lockedSum - annual) > 0.01) {
    throw badRequest('Com todos os meses ajustados, a soma deles precisa ser igual à meta anual.');
  }

  const remaining = annual - lockedSum;
  const freeWeight = sum(free.map((i) => weights[i]));
  const result = months.map((month, i) => ({
    month,
    meta: locked[i] ? round2(overrides[month]) : 0,
    locked: locked[i],
  }));

  let assigned = 0;
  free.forEach((i, pos) => {
    const isLast = pos === free.length - 1;
    const share = freeWeight > 0 ? weights[i] / freeWeight : 1 / free.length;
    const meta = isLast ? round2(remaining - assigned) : round2(remaining * share);
    result[i].meta = meta;
    assigned += meta;
  });
  return result;
}

/** Meta de cada dia do ano: a meta do mês repartida pelo peso do dia da semana. */
function dailyTargets(year, monthMetas, dowWeights) {
  const out = {};
  for (let m = 1; m <= 12; m += 1) {
    const days = Array.from({ length: daysInMonth(year, m) }, (_, i) => dateKey(year, m, i + 1));
    let weights = days.map((k) => dowWeights[dayOfWeek(k)]);
    if (sum(weights) <= 0) weights = days.map(() => 1);
    const totalW = sum(weights);
    days.forEach((k, i) => {
      out[k] = (monthMetas[m - 1] * weights[i]) / totalW;
    });
  }
  return out;
}

/** Semestres, trimestres, meses, quinzenas e semanas do ano (datas inclusivas). */
function buildGoalPeriods(year) {
  const first = dateKey(year, 1, 1);
  const last = dateKey(year, 12, 31);
  const monthEnd = (m) => dateKey(year, m, daysInMonth(year, m));

  const semesters = [1, 2].map((s) => ({
    key: `S:${year}-S${s}`,
    label: `${s}º semestre`,
    start: dateKey(year, s === 1 ? 1 : 7, 1),
    end: monthEnd(s === 1 ? 6 : 12),
  }));
  const quarters = [1, 2, 3, 4].map((q) => ({
    key: `Q:${year}-Q${q}`,
    label: `${q}º trimestre`,
    start: dateKey(year, (q - 1) * 3 + 1, 1),
    end: monthEnd(q * 3),
  }));
  const months = Array.from({ length: 12 }, (_, i) => ({
    key: `M:${monthKey(year, i + 1)}`,
    label: MONTH_LABELS[i],
    start: dateKey(year, i + 1, 1),
    end: monthEnd(i + 1),
  }));
  const fortnights = [];
  for (let m = 1; m <= 12; m += 1) {
    fortnights.push(
      { key: `F:${monthKey(year, m)}-1`, label: `1ª quinzena ${MONTH_SHORT[m - 1]}`, start: dateKey(year, m, 1), end: dateKey(year, m, 15) },
      { key: `F:${monthKey(year, m)}-2`, label: `2ª quinzena ${MONTH_SHORT[m - 1]}`, start: dateKey(year, m, 16), end: monthEnd(m) },
    );
  }

  // Semanas de segunda a domingo, cortadas nos limites do ano.
  const weeks = [];
  let monday = shiftDateKey(first, -((dayOfWeek(first) + 6) % 7));
  let n = 1;
  while (monday <= last) {
    const sunday = shiftDateKey(monday, 6);
    const start = monday < first ? first : monday;
    const end = sunday > last ? last : sunday;
    weeks.push({
      key: `W:${year}-${pad(n)}`,
      label: `Sem ${n} · ${shortDate(start)}–${shortDate(end)}`,
      start,
      end,
    });
    monday = shiftDateKey(monday, 7);
    n += 1;
  }

  return {
    annual: { key: `Y:${year}`, label: String(year), start: first, end: last },
    semesters,
    quarters,
    months,
    fortnights,
    weeks,
  };
}

/** Fração já decorrida do dia de hoje em SP (0-1). */
function elapsedDayFraction(now) {
  const shifted = new Date(now.getTime() - SP_OFFSET_MS);
  const ms = shifted.getUTCHours() * 3600000 + shifted.getUTCMinutes() * 60000 + shifted.getUTCSeconds() * 1000;
  return ms / 86400000;
}

/**
 * Progresso de um período contra a meta.
 * @param {{ start: string, end: string }} period datas inclusivas
 * @param {Record<string, number>} targetsByDay
 * @param {Record<string, number>} actualByDay
 * @param {string} todayKey
 * @param {number} dayFraction quanto do dia de hoje já passou (0-1)
 */
function periodProgress(period, targetsByDay, actualByDay, todayKey, dayFraction = 1) {
  let meta = 0;
  let realizado = 0;
  let esperado = 0;
  let diasRestantes = 0;
  for (let k = period.start; k <= period.end; k = shiftDateKey(k, 1)) {
    const t = targetsByDay[k] || 0;
    meta += t;
    realizado += actualByDay[k] || 0;
    if (k < todayKey) esperado += t;
    else if (k === todayKey) esperado += t * dayFraction;
    if (k >= todayKey && t > 0) diasRestantes += 1;
  }

  meta = round2(meta);
  realizado = round2(realizado);
  const base = {
    key: period.key,
    label: period.label,
    start: period.start,
    end: period.end,
    meta,
    realizado,
    pct: meta > 0 ? round1((realizado / meta) * 100) : null,
    falta: round2(Math.max(0, meta - realizado)),
    excedente: round2(Math.max(0, realizado - meta)),
  };

  if (todayKey > period.end) {
    return { ...base, fase: 'fechado', status: realizado >= meta ? 'batida' : 'nao_batida' };
  }
  if (todayKey < period.start) {
    return { ...base, fase: 'futuro', status: 'futura' };
  }

  esperado = round2(esperado);
  let status;
  if (meta > 0 && realizado >= meta) status = 'batida';
  else if (esperado <= 0) status = 'no_ritmo';
  else {
    const ratio = realizado / esperado;
    if (ratio >= 1 + ON_PACE_TOLERANCE) status = 'adiantada';
    else if (ratio >= 1 - ON_PACE_TOLERANCE) status = 'no_ritmo';
    else status = 'atrasada';
  }

  return {
    ...base,
    fase: 'andamento',
    status,
    esperadoAteHoje: esperado,
    projecao: esperado > 0 ? round2((realizado / esperado) * meta) : null,
    porDiaRestante: diasRestantes > 0 && base.falta > 0 ? round2(base.falta / diasRestantes) : null,
    diasRestantes,
  };
}

/** O que é preciso por mês, até o fim do ano, para fechar a meta anual. */
function buildReplan(months, annual) {
  if (annual.fase !== 'andamento') return null;
  const remaining = months.filter((m) => m.fase !== 'fechado');
  if (!remaining.length) return null;
  const current = remaining.find((m) => m.fase === 'andamento');
  const plannedRemaining = Math.max(0, sum(remaining.map((m) => m.meta)) - (current ? current.realizado : 0));
  const n = remaining.length;
  const porMesNecessario = round2(annual.falta / n);
  const porMesPlanejado = round2(plannedRemaining / n);
  return {
    mesesRestantes: n,
    faltaAno: annual.falta,
    porMesNecessario,
    porMesPlanejado,
    diferencaPorMes: round2(porMesNecessario - porMesPlanejado),
  };
}

/**
 * Visão completa das metas de um ano.
 * @param {object} input
 * @param {number} input.year
 * @param {number|null} input.annualTarget sem meta, devolve só a sugestão
 * @param {Record<string, number>} [input.overrides]
 * @param {number[]} input.prevYearByMonth faturamento do ano anterior, 12 meses
 * @param {number[]} input.revenueByWeekday faturamento histórico por dia da semana
 * @param {Record<string, number>} input.actualByDay faturamento do ano por dia
 * @param {Date} input.now
 */
function buildGoalOverview({
  year,
  annualTarget,
  distribution = 'igual',
  overrides = {},
  prevYearByMonth = [],
  revenueByWeekday = [],
  actualByDay = {},
  now = new Date(),
}) {
  const seasonality = seasonalWeights(prevYearByMonth);
  const prevYearRevenue = round2(sum(prevYearByMonth));
  const prevYearMonths = prevYearByMonth.filter((v) => Number(v) > 0).length;
  // Ano anterior incompleto (começou a usar o sistema no meio do ano): anualiza a base.
  const base = prevYearMonths > 0 && prevYearMonths < 12 ? (prevYearRevenue * 12) / prevYearMonths : prevYearRevenue;
  const suggestion = {
    prevYearRevenue,
    prevYearMonths,
    baseAnualizada: base !== prevYearRevenue ? round2(base) : null,
    /** Se há histórico suficiente para oferecer a divisão por sazonalidade. */
    sazonalidadeDisponivel: seasonality.source === 'sazonal',
    weightsSource: seasonality.source,
    sugestoes: base > 0
      ? [5, 10, 20].map((p) => ({ pct: p, valor: Math.round((base * (1 + p / 100)) / 100) * 100 }))
      : [],
  };
  if (!(Number(annualTarget) > 0)) {
    return { year, hasGoal: false, suggestion };
  }

  // Padrão: igual por mês. Sazonalidade só quando escolhida e com histórico suficiente.
  const useSeasonal = distribution === 'sazonal' && seasonality.source === 'sazonal';
  const weights = useSeasonal ? seasonality.weights : Array(12).fill(1 / 12);
  const weightsSource = useSeasonal ? 'sazonal' : 'igual';
  const monthsDist = distributeAnnual(year, annualTarget, weights, overrides);
  const targets = dailyTargets(year, monthsDist.map((d) => d.meta), weekdayWeights(revenueByWeekday));
  const periods = buildGoalPeriods(year);
  const shifted = new Date(now.getTime() - SP_OFFSET_MS);
  const todayKey = shifted.toISOString().slice(0, 10);
  const fraction = elapsedDayFraction(now);
  const progress = (p) => periodProgress(p, targets, actualByDay, todayKey, fraction);

  const annual = progress(periods.annual);
  const months = periods.months.map((p, i) => ({ ...progress(p), locked: monthsDist[i].locked }));
  const lists = {
    semesters: periods.semesters.map(progress),
    quarters: periods.quarters.map(progress),
    months,
    fortnights: periods.fortnights.map(progress),
    weeks: periods.weeks.map(progress),
  };
  const inProgress = (list) => list.find((p) => p.fase === 'andamento') || null;

  return {
    year,
    hasGoal: true,
    suggestion,
    distribution: useSeasonal ? 'sazonal' : 'igual',
    weightsSource,
    annual,
    ...lists,
    current: {
      semana: inProgress(lists.weeks),
      quinzena: inProgress(lists.fortnights),
      mes: inProgress(lists.months),
      trimestre: inProgress(lists.quarters),
      semestre: inProgress(lists.semesters),
      ano: annual.fase === 'andamento' ? annual : null,
    },
    replan: buildReplan(months, annual),
    /** [data, meta, realizado] de cada dia: base do filtro de intervalo personalizado. */
    daily: yearDateKeys(year).map((k) => [k, round2(targets[k] || 0), round2(actualByDay[k] || 0)]),
  };
}

/** Progresso da meta para uma chave de período do Check-up (M/Q/S/Y). */
function goalProgressForPeriodKey(overview, periodKey) {
  if (!overview?.hasGoal) return null;
  const key = String(periodKey || '').toUpperCase();
  const all = [overview.annual, ...overview.semesters, ...overview.quarters, ...overview.months];
  const item = all.find((p) => p.key === key);
  if (!item) return null;
  const { meta, realizado, pct, falta, excedente, status, fase, esperadoAteHoje, projecao } = item;
  return { meta, realizado, pct, falta, excedente, status, fase, esperadoAteHoje, projecao };
}

module.exports = {
  seasonalWeights,
  weekdayWeights,
  distributeAnnual,
  dailyTargets,
  buildGoalPeriods,
  periodProgress,
  buildGoalOverview,
  goalProgressForPeriodKey,
  yearDateKeys,
  dayOfWeek,
};
