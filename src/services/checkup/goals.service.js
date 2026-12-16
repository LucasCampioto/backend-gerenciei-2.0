const Sale = require('../../models/Sale');
const CheckupGoal = require('../../models/CheckupGoal');
const { spMonthStart, spDateKey } = require('../../utils/checkupPeriod');
const { buildGoalOverview, dayOfWeek } = require('../../utils/checkup/goals');

/**
 * Faturamento por dia (fuso de SP) do ano anterior e do ano da meta.
 * Uma agregação só: dela saem a sazonalidade, o peso dos dias da semana e o realizado.
 */
async function revenueByDay(userId, year) {
  // Import tardio: facts.service também é usado por quem importa este serviço.
  const { salesMatch } = require('./facts.service');
  const start = spMonthStart(year - 1, 1);
  const end = new Date(spMonthStart(year + 1, 1).getTime() - 1);
  const rows = await Sale.aggregate([
    { $match: salesMatch(userId, start, end) },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'America/Sao_Paulo' } },
        receita: { $sum: { $ifNull: ['$totalValue', 0] } },
      },
    },
  ]);
  return Object.fromEntries(rows.map((r) => [r._id, r.receita]));
}

/**
 * Monta as entradas puras de buildGoalOverview a partir do faturamento diário.
 * Peso do dia da semana: últimos 365 dias antes de hoje (ou o ano inteiro, se já passou).
 */
function splitHistory(byDay, year, now) {
  const prefixYear = `${year}-`;
  const prefixPrev = `${year - 1}-`;
  const todayKey = spDateKey(now);
  const prevYearByMonth = Array(12).fill(0);
  const revenueByWeekday = Array(7).fill(0);
  const actualByDay = {};

  const endKey = todayKey < `${year}-12-31` ? todayKey : `${year}-12-31`;
  const endDate = new Date(`${endKey}T00:00:00Z`);
  const startKey = new Date(endDate.getTime() - 365 * 86400000).toISOString().slice(0, 10);

  for (const [day, value] of Object.entries(byDay)) {
    if (day.startsWith(prefixPrev)) prevYearByMonth[Number(day.slice(5, 7)) - 1] += value;
    if (day.startsWith(prefixYear)) actualByDay[day] = value;
    if (day >= startKey && day < endKey) revenueByWeekday[dayOfWeek(day)] += value;
  }

  // Meta do ano que vem com o ano base ainda em andamento: o mês atual está
  // incompleto e puxaria a sazonalidade para baixo. Projeta o mês inteiro.
  if (todayKey.startsWith(prefixPrev)) {
    const [ty, tm, td] = todayKey.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    prevYearByMonth[tm - 1] = (prevYearByMonth[tm - 1] * daysInMonth) / td;
  }
  return { prevYearByMonth, revenueByWeekday, actualByDay };
}

function overridesToObject(map) {
  if (!map) return {};
  return map instanceof Map ? Object.fromEntries(map) : { ...map };
}

function assertOverridesInYear(year, overrides) {
  const bad = Object.keys(overrides || {}).find((k) => !k.startsWith(`${year}-`));
  if (bad) {
    const err = new Error(`O mês ${bad} não pertence a ${year}.`);
    err.statusCode = 400;
    throw err;
  }
}

function goalSummary(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    year: doc.year,
    metric: doc.metric,
    annualTarget: doc.annualTarget,
    distribution: doc.distribution || 'igual',
    monthlyOverrides: overridesToObject(doc.monthlyOverrides),
    updatedAt: doc.updatedAt,
  };
}

/** Visão completa das metas do ano (com ou sem meta cadastrada). */
async function getGoalOverview(userId, year, now = new Date()) {
  const [goal, byDay] = await Promise.all([
    CheckupGoal.findOne({ userId, year, metric: 'faturamento' }).lean(),
    revenueByDay(userId, year),
  ]);
  const overview = buildGoalOverview({
    year,
    annualTarget: goal?.annualTarget ?? null,
    distribution: goal?.distribution || 'igual',
    overrides: overridesToObject(goal?.monthlyOverrides),
    ...splitHistory(byDay, year, now),
    now,
  });
  return { goal: goalSummary(goal), ...overview };
}

/** Mesma conta sem gravar: usada pela prévia da tela de edição. */
async function previewGoal(userId, { year, annualTarget, distribution, monthlyOverrides }, now = new Date()) {
  assertOverridesInYear(year, monthlyOverrides);
  const byDay = await revenueByDay(userId, year);
  return buildGoalOverview({
    year,
    annualTarget,
    distribution,
    overrides: monthlyOverrides,
    ...splitHistory(byDay, year, now),
    now,
  });
}

/** Grava (ou substitui) a meta do ano. Valida a distribuição antes de salvar. */
async function saveGoal({ tenantFields, actorUserId, year, annualTarget, distribution, monthlyOverrides }, now = new Date()) {
  const overview = await previewGoal(tenantFields.userId, { year, annualTarget, distribution, monthlyOverrides }, now);
  await CheckupGoal.findOneAndUpdate(
    { userId: tenantFields.userId, year, metric: 'faturamento' },
    {
      $set: { annualTarget, distribution, monthlyOverrides, updatedByUserId: actorUserId || null },
      $setOnInsert: { ...tenantFields, year, metric: 'faturamento' },
    },
    { upsert: true, new: true, runValidators: true }
  );
  return overview;
}

async function deleteGoal(userId, year) {
  const res = await CheckupGoal.deleteOne({ userId, year, metric: 'faturamento' });
  return res.deletedCount > 0;
}

/** Overview só quando há meta cadastrada (usado pelos facts do Check-up). */
async function getGoalOverviewIfExists(userId, year, now = new Date()) {
  const exists = await CheckupGoal.exists({ userId, year, metric: 'faturamento' });
  if (!exists) return null;
  return getGoalOverview(userId, year, now);
}

module.exports = { getGoalOverview, getGoalOverviewIfExists, previewGoal, saveGoal, deleteGoal, splitHistory };
