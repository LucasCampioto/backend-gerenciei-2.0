const mongoose = require('mongoose');
const Sale = require('../../models/Sale');
const Expense = require('../../models/Expense');
const { RECURRING } = require('../../utils/expenseRecurrence');
const {
  comparisonWindows,
  periodRange,
  previousPeriodKey,
  nextPeriodKey,
  spMonthKey,
  spMonthStart,
  isFuturePeriod,
} = require('../../utils/checkupPeriod');
const { summarizeExpenses } = require('../../utils/checkup/expenses');
const { buildDre, breakEvenMonthlyRevenue, buildMonthlySeries } = require('../../utils/checkup/dre');
const { buildCostBreakdown, monthlyBaselineByCategory } = require('../../utils/checkup/costs');
const { computeHealthScore, buildSignals } = require('../../utils/checkup/score');
const { buildDataQuality } = require('../../utils/checkup/dataQuality');
const { expenseCostType } = require('../../constants/expenseCategories');
const { pct, variation, ppDiff } = require('../../utils/checkup/math');
const { goalProgressForPeriodKey } = require('../../utils/checkup/goals');

const BASELINE_MONTHS = 6;

const SALES_GROUP_FIELDS = {
  receita: { $sum: { $ifNull: ['$totalValue', 0] } },
  descontos: { $sum: { $ifNull: ['$discount', 0] } },
  descontosCupom: {
    $sum: { $cond: [{ $ifNull: ['$couponId', false] }, { $ifNull: ['$discount', 0] }, 0] },
  },
  taxas: { $sum: { $ifNull: ['$paymentFeeValue', 0] } },
  comissoes: { $sum: { $ifNull: ['$commissionValue', 0] } },
  vendas: { $sum: 1 },
};

function toObjectId(id) {
  return id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(String(id));
}

function salesMatch(userId, start, end) {
  return { userId, isDemo: { $ne: true }, createdAt: { $gte: start, $lte: end } };
}

/** Resumo de vendas de uma janela + clientes ativos e recorrentes. */
async function salesSummary(userId, start, end) {
  const [result] = await Sale.aggregate([
    { $match: salesMatch(userId, start, end) },
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              ...SALES_GROUP_FIELDS,
              semCliente: { $sum: { $cond: [{ $ifNull: ['$clientId', false] }, 0, 1] } },
            },
          },
        ],
        byMethod: [
          {
            $group: {
              _id: '$paymentMethod',
              receita: { $sum: { $ifNull: ['$totalValue', 0] } },
              taxas: { $sum: { $ifNull: ['$paymentFeeValue', 0] } },
              vendas: { $sum: 1 },
            },
          },
        ],
        clients: [
          { $match: { clientId: { $ne: null } } },
          { $group: { _id: '$clientId' } },
        ],
      },
    },
  ]);

  const totals = result?.totals?.[0] || {};
  const clientIds = (result?.clients || []).map((c) => c._id);

  // Recorrente: 2+ compras até o fim do período. Novo: primeira compra dentro do período.
  let recorrentes = 0;
  let novos = 0;
  if (clientIds.length) {
    const [history] = await Sale.aggregate([
      {
        $match: {
          userId,
          isDemo: { $ne: true },
          clientId: { $in: clientIds },
          createdAt: { $lte: end },
        },
      },
      { $group: { _id: '$clientId', compras: { $sum: 1 }, primeira: { $min: '$createdAt' } } },
      {
        $group: {
          _id: null,
          recorrentes: { $sum: { $cond: [{ $gte: ['$compras', 2] }, 1, 0] } },
          novos: { $sum: { $cond: [{ $gte: ['$primeira', start] }, 1, 0] } },
        },
      },
    ]);
    recorrentes = history?.recorrentes || 0;
    novos = history?.novos || 0;
  }

  return {
    receita: totals.receita || 0,
    descontos: totals.descontos || 0,
    descontosCupom: totals.descontosCupom || 0,
    taxas: totals.taxas || 0,
    comissoes: totals.comissoes || 0,
    vendas: totals.vendas || 0,
    semCliente: totals.semCliente || 0,
    byMethod: (result?.byMethod || []).map((m) => ({
      method: m._id, receita: m.receita, taxas: m.taxas, vendas: m.vendas,
    })),
    clientes: {
      ativos: clientIds.length,
      recorrentes,
      novos,
      pctRecorrentes: pct(recorrentes, clientIds.length),
    },
  };
}

/** Vendas agrupadas por mês (fuso de SP). */
async function salesByMonth(userId, start, end) {
  const rows = await Sale.aggregate([
    { $match: salesMatch(userId, start, end) },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'America/Sao_Paulo' } },
        ...SALES_GROUP_FIELDS,
      },
    },
  ]);
  return Object.fromEntries(rows.map((r) => [r._id, r]));
}

/** Gastos únicos criados na janela + todos os recorrentes (expandidos em JS). */
function loadExpenses(userId, start, end) {
  return Expense.find({
    userId,
    $or: [
      { recurrence: { $in: RECURRING } },
      { createdAt: { $gte: start, $lte: end } },
    ],
  })
    .select('value category recurrence recurrenceStart recurrenceEnd createdAt')
    .lean();
}

function dreLite(dre) {
  return {
    receita: dre.receita,
    gastos: dre.gastos,
    lucro: dre.lucro,
    margemLiquidaPct: dre.margemLiquidaPct,
    ticketMedio: dre.ticketMedio,
    vendas: dre.vendas,
  };
}

function compare(current, other, range) {
  return {
    key: range.key,
    label: range.label,
    ...dreLite(other),
    receitaPct: variation(current.receita, other.receita),
    lucroPct: variation(current.lucro, other.lucro),
    gastosPct: variation(current.gastos, other.gastos),
    ticketPct: variation(current.ticketMedio, other.ticketMedio),
    margemPp: ppDiff(current.margemLiquidaPct, other.margemLiquidaPct),
  };
}

/**
 * Todos os números do Check-up para um período. Determinístico: a IA só lê isto.
 * @param {string|import('mongoose').Types.ObjectId} scopeUserId  dono da clínica
 * @param {string} periodKey
 * @param {Date} [now]
 */
async function buildCheckupFacts(scopeUserId, periodKey, now = new Date()) {
  if (isFuturePeriod(periodKey, now)) {
    const err = new Error('Esse período ainda não começou.');
    err.statusCode = 400;
    throw err;
  }

  const userId = toObjectId(scopeUserId);
  const windows = comparisonWindows(periodKey, now);
  const { current, previous, lastYear, partial } = windows;

  const currentMonthKey = spMonthKey(now);
  const monthsStarted = current.months.filter((m) => m <= currentMonthKey);
  const [firstYear, firstMonth] = current.months[0].split('-').map(Number);
  const baselineStart = spMonthStart(
    firstMonth - BASELINE_MONTHS < 1 ? firstYear - 1 : firstYear,
    ((firstMonth - BASELINE_MONTHS - 1 + 12) % 12) + 1
  );
  const baselineEnd = new Date(current.start.getTime() - 1);
  const earliest = new Date(Math.min(lastYear.start.getTime(), baselineStart.getTime()));

  // Import tardio: goals.service usa salesMatch deste arquivo.
  const { getGoalOverviewIfExists } = require('./goals.service');
  const goalYear = Number(current.months[0].slice(0, 4));

  const [curSales, prevSales, lastYearSales, monthlySales, expenses, goalOverview] = await Promise.all([
    salesSummary(userId, current.start, current.end),
    salesSummary(userId, previous.start, previous.end),
    salesSummary(userId, lastYear.start, lastYear.end),
    salesByMonth(userId, current.start, current.end),
    loadExpenses(userId, earliest, current.end),
    getGoalOverviewIfExists(userId, goalYear, now),
  ]);

  const curExp = summarizeExpenses(expenses, current.start, current.end);
  const prevExp = summarizeExpenses(expenses, previous.start, previous.end);
  const lastYearExp = summarizeExpenses(expenses, lastYear.start, lastYear.end);
  const baselineExp = summarizeExpenses(expenses, baselineStart, baselineEnd);

  const dre = buildDre(curSales, curExp);
  const previousDre = buildDre(prevSales, prevExp);
  const lastYearDre = buildDre(lastYearSales, lastYearExp);

  const monthly = buildMonthlySeries(monthsStarted, monthlySales, curExp, expenseCostType);
  const costs = buildCostBreakdown({
    dre,
    sales: curSales,
    expenses: curExp,
    previousExpenses: prevExp,
    baseline: monthlyBaselineByCategory(baselineExp),
    monthsElapsed: monthsStarted.length,
  });

  const clientes = curSales.clientes;
  const score = computeHealthScore({ dre, previousDre: previousDre.receita ? previousDre : null, clientes });
  const signals = buildSignals({
    partial,
    dre,
    previousDre: previousDre.receita ? previousDre : null,
    lastYearDre: lastYearDre.receita ? lastYearDre : null,
    costs,
    clientes,
  });
  const dataQuality = buildDataQuality({
    partial,
    series: monthly.series,
    dre,
    vendasSemClientePct: pct(curSales.semCliente, curSales.vendas),
  });

  return {
    period: {
      key: current.key,
      type: current.type,
      label: current.label,
      start: current.start,
      end: current.end,
      partial,
      elapsedPct: Math.round(windows.elapsedRatio * 100),
      months: current.months,
      previousKey: previousPeriodKey(current.key),
      nextKey: isFuturePeriod(nextPeriodKey(current.key), now) ? null : nextPeriodKey(current.key),
    },
    dre,
    monthly,
    breakEvenMensal: breakEvenMonthlyRevenue(dre, monthsStarted.length),
    comparisons: {
      anterior: previousDre.receita || previousDre.gastos ? compare(dre, previousDre, periodRange(previous.key)) : null,
      anoAnterior: lastYearDre.receita || lastYearDre.gastos ? compare(dre, lastYearDre, periodRange(lastYear.key)) : null,
    },
    costs,
    clientes,
    score,
    signals,
    dataQuality,
    /** Meta de faturamento do período (null sem meta cadastrada). */
    meta: goalProgressForPeriodKey(goalOverview, current.key),
    generatedAt: now,
  };
}

module.exports = { buildCheckupFacts, salesMatch, toObjectId };
