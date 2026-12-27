const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const { monthlyExpenseTotals } = require('../utils/expenseRecurrence');
const Client = require('../models/Client');
const Procedure = require('../models/Procedure');
const { buildSaleItemsAllocationStages } = require('../utils/saleAggregation');
const {
  round2,
  pct,
  monthLabel,
  monthKey,
  parseMonthKey,
  rankMonths,
  percentileSorted,
  classifyTicketBand,
  emptyTicketBands,
  buildContrastDiff,
  mergeProcedureMaps,
  isCourseProcedure,
} = require('../utils/winningMonthsFacts');

const TZ = 'America/Sao_Paulo';

function yearBounds(year) {
  const start = new Date(`${year}-01-01T00:00:00.000-03:00`);
  const end = new Date(`${year}-12-31T23:59:59.999-03:00`);
  return { start, end };
}

function last12MonthsBounds(now = new Date()) {
  const end = now;
  const start = new Date(now);
  start.setMonth(start.getMonth() - 11);
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  return { start, end, rolling: true };
}

async function loadMonthlySalesTotals(userObjectId, start, end) {
  return Sale.aggregate([
    {
      $match: {
        userId: userObjectId,
        createdAt: { $gte: start, $lte: end },
        isDemo: { $ne: true },
      },
    },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: TZ },
        },
        faturamentoBruto: { $sum: '$totalValue' },
        faturamentoLiquido: { $sum: '$netValue' },
        comissao: { $sum: '$commissionValue' },
        quantidadeVendas: { $sum: 1 },
      },
    },
  ]);
}

async function loadMonthlyExpenses(userObjectId, start, end) {
  return monthlyExpenseTotals(userObjectId, start, end);
}

async function loadFirstSaleByClient(userObjectId) {
  const rows = await Sale.aggregate([
    {
      $match: {
        userId: userObjectId,
        clientId: { $exists: true, $ne: null },
        isDemo: { $ne: true },
      },
    },
    {
      $group: {
        _id: '$clientId',
        firstSaleAt: { $min: '$createdAt' },
      },
    },
  ]);
  const map = new Map();
  for (const row of rows) {
    map.set(String(row._id), row.firstSaleAt);
  }
  return map;
}

async function loadSalesInRange(userObjectId, start, end) {
  return Sale.find({
    userId: userObjectId,
    createdAt: { $gte: start, $lte: end },
    isDemo: { $ne: true },
  })
    .select(
      'clientId netValue totalValue commissionValue paymentMethod employeeId employeeName createdAt platformAttribution items'
    )
    .lean();
}

async function loadProcedureMix(userObjectId, start, end) {
  const rows = await Sale.aggregate([
    {
      $match: {
        userId: userObjectId,
        createdAt: { $gte: start, $lte: end },
        isDemo: { $ne: true },
      },
    },
    ...buildSaleItemsAllocationStages(),
    { $unwind: '$items' },
    {
      $group: {
        _id: {
          monthKey: {
            $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: TZ },
          },
          procedureId: '$items.procedureId',
          procedureName: '$items.procedureName',
        },
        quantidade: { $sum: '$items.quantity' },
        revenue: { $sum: '$items.netValueAllocated' },
      },
    },
  ]);

  const procedureIds = [
    ...new Set(
      rows
        .map((r) => r._id.procedureId)
        .filter(Boolean)
        .map((id) => String(id))
    ),
  ].filter((id) => mongoose.Types.ObjectId.isValid(id));

  const categoryById = new Map();
  if (procedureIds.length) {
    const procs = await Procedure.find({
      _id: { $in: procedureIds.map((id) => new mongoose.Types.ObjectId(id)) },
    })
      .select('_id category name')
      .lean();
    for (const p of procs) {
      categoryById.set(String(p._id), p.category || null);
    }
  }

  const byMonth = new Map();
  for (const row of rows) {
    const key = row._id.monthKey;
    const procedureId = row._id.procedureId ? String(row._id.procedureId) : null;
    const procedureName = row._id.procedureName || 'Sem nome';
    const category = procedureId ? categoryById.get(procedureId) : null;
    const entry = {
      procedureId,
      procedureName,
      category: category || null,
      quantidade: row.quantidade || 0,
      revenue: round2(row.revenue || 0),
      ticketMedio:
        row.quantidade > 0 ? round2((row.revenue || 0) / row.quantidade) : 0,
    };
    // Playbook/ticket: só procedimentos para cliente (sem cursos)
    if (isCourseProcedure(entry)) continue;

    const list = byMonth.get(key) || [];
    list.push(entry);
    byMonth.set(key, list);
  }
  for (const [key, list] of byMonth) {
    byMonth.set(
      key,
      list.sort((a, b) => b.revenue - a.revenue).slice(0, 12)
    );
  }
  return byMonth;
}

function saleMonthKey(sale) {
  const d = new Date(sale.createdAt);
  // Format in America/Sao_Paulo roughly via locale
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  return `${y}-${m}`;
}

function isFirstSale(sale, firstSaleMap) {
  if (!sale.clientId) return false;
  const first = firstSaleMap.get(String(sale.clientId));
  if (!first) return false;
  return Math.abs(new Date(sale.createdAt) - new Date(first)) < 1000;
}

function attributionFeature(sale) {
  return sale.platformAttribution?.feature || null;
}

function enrichMonthDetail(key, base, sales, procedures, firstSaleMap, ticketCuts) {
  const { year, month } = parseMonthKey(key);
  const bands = emptyTicketBands();
  let newCount = 0;
  let returningCount = 0;
  let newRevenue = 0;
  let returningRevenue = 0;
  let upsellRevenue = 0;
  let upsellCount = 0;
  let reactivationRevenue = 0;
  let reactivationCount = 0;
  let journeyRevenue = 0;
  let journeyCount = 0;
  const paymentMap = new Map();
  const employeeMap = new Map();
  const leadSourceMap = new Map();

  for (const sale of sales) {
    const net = Number(sale.netValue || 0);
    const band = classifyTicketBand(net, ticketCuts.p33, ticketCuts.p66);
    bands[band].count += 1;
    bands[band].revenue = round2(bands[band].revenue + net);

    const first = isFirstSale(sale, firstSaleMap);
    if (sale.clientId) {
      if (first) {
        newCount += 1;
        newRevenue = round2(newRevenue + net);
      } else {
        returningCount += 1;
        returningRevenue = round2(returningRevenue + net);
      }
    }

    const feature = attributionFeature(sale);
    if (feature === 'agenda_upsell') {
      upsellCount += 1;
      upsellRevenue = round2(
        upsellRevenue + Number(sale.platformAttribution?.attributedAmount || net)
      );
    }
    if (
      feature === 'whatsapp_reactivation'
      || feature === 'whatsapp_inactive_return'
      || feature === 'whatsapp_due_return'
    ) {
      reactivationCount += 1;
      reactivationRevenue = round2(
        reactivationRevenue + Number(sale.platformAttribution?.attributedAmount || net)
      );
    }
    if (feature === 'commercial_journey') {
      journeyCount += 1;
      journeyRevenue = round2(
        journeyRevenue + Number(sale.platformAttribution?.attributedAmount || net)
      );
    }

    const pm = sale.paymentMethod || 'outro';
    const pay = paymentMap.get(pm) || { method: pm, count: 0, amount: 0 };
    pay.count += 1;
    pay.amount = round2(pay.amount + net);
    paymentMap.set(pm, pay);

    if (sale.employeeId) {
      const eid = String(sale.employeeId);
      const emp = employeeMap.get(eid) || {
        employeeId: eid,
        employeeName: sale.employeeName || 'Colaborador',
        count: 0,
        revenue: 0,
      };
      emp.count += 1;
      emp.revenue = round2(emp.revenue + net);
      employeeMap.set(eid, emp);
    }
  }

  const totalSales = base.quantidadeVendas || sales.length || 0;
  const totalRev = base.faturamentoLiquido || 0;

  return {
    key,
    year,
    month,
    label: monthLabel(year, month),
    faturamentoBruto: round2(base.faturamentoBruto || 0),
    faturamentoLiquido: round2(totalRev),
    comissao: round2(base.comissao || 0),
    quantidadeVendas: totalSales,
    ticketMedio: totalSales > 0 ? round2(totalRev / totalSales) : 0,
    gastos: round2(base.gastos || 0),
    lucro: round2(totalRev - (base.gastos || 0)),
    newClients: { count: newCount, revenue: newRevenue },
    returningClients: { count: returningCount, revenue: returningRevenue },
    pctNewClients: pct(newCount, newCount + returningCount),
    pctReturningClients: pct(returningCount, newCount + returningCount),
    ticketBands: bands,
    pctHighTicket: pct(bands.high.count, totalSales),
    pctLowTicket: pct(bands.low.count, totalSales),
    upsell: { count: upsellCount, revenue: upsellRevenue },
    pctUpsellRevenue: pct(upsellRevenue, totalRev),
    reactivation: { count: reactivationCount, revenue: reactivationRevenue },
    pctReactivationRevenue: pct(reactivationRevenue, totalRev),
    journey: { count: journeyCount, revenue: journeyRevenue },
    pctJourneyRevenue: pct(journeyRevenue, totalRev),
    procedures: procedures || [],
    paymentMethods: [...paymentMap.values()].sort((a, b) => b.amount - a.amount).slice(0, 6),
    topEmployees: [...employeeMap.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5),
    leadSources: [...leadSourceMap.values()],
  };
}

/**
 * Build deterministic facts for winning-months playbook.
 * @param {string} userId
 * @param {{ year?: number }} options
 */
async function buildWinningMonthsFacts(userId, { year } = {}) {
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const targetYear = Number(year) || new Date().getFullYear();
  let { start, end } = yearBounds(targetYear);
  let rangeMode = 'calendar_year';

  let monthlySales = await loadMonthlySalesTotals(userObjectId, start, end);
  const monthsWithSales = monthlySales.filter((r) => (r.quantidadeVendas || 0) > 0);

  if (monthsWithSales.length < 3) {
    const rolling = last12MonthsBounds();
    start = rolling.start;
    end = rolling.end;
    rangeMode = 'last_12_months';
    monthlySales = await loadMonthlySalesTotals(userObjectId, start, end);
  }

  const monthlyExpenses = await loadMonthlyExpenses(userObjectId, start, end);
  const expenseMap = new Map(
    monthlyExpenses.map((r) => [r._id, round2(r.gastos || 0)])
  );

  const summaries = monthlySales.map((r) => {
    const key = r._id;
    const { year: y, month: m } = parseMonthKey(key);
    const faturamentoLiquido = round2(r.faturamentoLiquido || 0);
    const quantidadeVendas = r.quantidadeVendas || 0;
    const gastos = expenseMap.get(key) || 0;
    return {
      key,
      year: y,
      month: m,
      label: monthLabel(y, m),
      faturamentoBruto: round2(r.faturamentoBruto || 0),
      faturamentoLiquido,
      comissao: round2(r.comissao || 0),
      quantidadeVendas,
      ticketMedio: quantidadeVendas > 0 ? round2(faturamentoLiquido / quantidadeVendas) : 0,
      gastos,
      lucro: round2(faturamentoLiquido - gastos),
    };
  });

  const { top, displayTop, contrast, allWithSales } = rankMonths(summaries, {
    analyzeN: 5,
    displayN: 3,
    contrastN: 3,
  });
  const focusKeys = new Set([...top, ...contrast].map((m) => m.key));

  if (!top.length) {
    return {
      year: targetYear,
      rangeMode,
      rangeStart: start.toISOString(),
      rangeEnd: end.toISOString(),
      topMonths: [],
      displayTopMonths: [],
      contrastMonths: [],
      allMonths: summaries,
      ticketCuts: { p33: 0, p66: 0 },
      topProceduresCombined: [],
      contrastProceduresCombined: [],
      diff: buildContrastDiff([], []),
      insufficientData: true,
    };
  }

  const sales = await loadSalesInRange(userObjectId, start, end);
  const nets = sales.map((s) => Number(s.netValue || 0)).sort((a, b) => a - b);
  const ticketCuts = {
    p33: percentileSorted(nets, 33),
    p66: percentileSorted(nets, 66),
  };

  const firstSaleMap = await loadFirstSaleByClient(userObjectId);
  const procedureByMonth = await loadProcedureMix(userObjectId, start, end);

  // Attach client leadSource for focus months (batch)
  const clientIds = [
    ...new Set(
      sales
        .filter((s) => focusKeys.has(saleMonthKey(s)) && s.clientId)
        .map((s) => String(s.clientId))
    ),
  ];
  const clients = clientIds.length
    ? await Client.find({ _id: { $in: clientIds }, userId: userObjectId })
      .select('leadSource sourceCampaignId sourceFormId')
      .lean()
    : [];
  const clientMap = new Map(clients.map((c) => [String(c._id), c]));

  const salesByMonth = new Map();
  for (const sale of sales) {
    const key = saleMonthKey(sale);
    if (!focusKeys.has(key)) continue;
    const list = salesByMonth.get(key) || [];
    list.push(sale);
    salesByMonth.set(key, list);
  }

  const enrich = (summary) => {
    const detail = enrichMonthDetail(
      summary.key,
      summary,
      salesByMonth.get(summary.key) || [],
      procedureByMonth.get(summary.key) || [],
      firstSaleMap,
      ticketCuts
    );

    const leadSources = new Map();
    for (const sale of salesByMonth.get(summary.key) || []) {
      if (!sale.clientId) continue;
      const client = clientMap.get(String(sale.clientId));
      const source = client?.leadSource || 'nao_informado';
      const row = leadSources.get(source) || { source, count: 0, revenue: 0 };
      row.count += 1;
      row.revenue = round2(row.revenue + Number(sale.netValue || 0));
      leadSources.set(source, row);
    }
    detail.leadSources = [...leadSources.values()].sort((a, b) => b.revenue - a.revenue);

    return detail;
  };

  const topMonths = top.map(enrich);
  const displayTopMonths = displayTop.map((summary) => {
    const found = topMonths.find((m) => m.key === summary.key);
    return found || enrich(summary);
  });
  const contrastMonths = contrast.map(enrich);

  return {
    year: targetYear,
    rangeMode,
    rangeStart: start.toISOString(),
    rangeEnd: end.toISOString(),
    monthsAnalyzed: allWithSales.length,
    topMonths,
    displayTopMonths,
    contrastMonths,
    allMonths: summaries.sort((a, b) => a.key.localeCompare(b.key)),
    ticketCuts,
    topProceduresCombined: mergeProcedureMaps(topMonths),
    contrastProceduresCombined: mergeProcedureMaps(contrastMonths),
    diff: buildContrastDiff(topMonths, contrastMonths),
    insufficientData: false,
  };
}

module.exports = {
  buildWinningMonthsFacts,
  yearBounds,
  last12MonthsBounds,
};
