const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const { sumExpensesInPeriod } = require('../utils/expenseRecurrence');
const { scopeUserId } = require('../utils/tenantScope');
const { buildSaleItemsAllocationStages } = require('../utils/saleAggregation');
const {
  buildFirstNDaysRange,
  assertDistinctMonths,
  buildDelta,
  round2,
} = require('../utils/periodMonthCompare');
const { buildPeriodMonthCompareInsights } = require('../utils/periodMonthCompareInsights');

async function aggregateSalesSummary(userObjectId, start, end) {
  const [result] = await Sale.aggregate([
    {
      $match: {
        userId: userObjectId,
        createdAt: { $gte: start, $lte: end },
        isDemo: { $ne: true },
      },
    },
    {
      $group: {
        _id: null,
        faturamentoBruto: { $sum: '$totalValue' },
        faturamentoLiquido: { $sum: '$netValue' },
        comissao: { $sum: '$commissionValue' },
        quantidadeVendas: { $sum: 1 },
      },
    },
  ]);

  const quantidadeVendas = result?.quantidadeVendas ?? 0;
  const faturamentoLiquido = result?.faturamentoLiquido ?? 0;

  return {
    faturamentoBruto: round2(result?.faturamentoBruto ?? 0),
    faturamentoLiquido: round2(faturamentoLiquido),
    comissao: round2(result?.comissao ?? 0),
    quantidadeVendas,
    ticketMedio: quantidadeVendas > 0 ? round2(faturamentoLiquido / quantidadeVendas) : 0,
  };
}

async function aggregateExpensesTotal(userObjectId, start, end) {
  return sumExpensesInPeriod(userObjectId, start, end);
}

async function aggregateProcedures(userObjectId, start, end) {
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
          procedureId: '$items.procedureId',
          procedureName: '$items.procedureName',
        },
        quantidade: { $sum: '$items.quantity' },
        faturamentoLiquido: { $sum: '$items.netValueAllocated' },
        comissao: { $sum: '$items.commissionValueAllocated' },
      },
    },
  ]);

  return rows.map((row) => ({
    procedureId: row._id.procedureId ? String(row._id.procedureId) : null,
    procedureName: row._id.procedureName || 'Sem nome',
    quantidade: row.quantidade || 0,
    faturamentoLiquido: round2(row.faturamentoLiquido || 0),
    comissao: round2(row.comissao || 0),
  }));
}

async function aggregatePaymentMethods(userObjectId, start, end) {
  const rows = await Sale.aggregate([
    {
      $match: {
        userId: userObjectId,
        createdAt: { $gte: start, $lte: end },
        isDemo: { $ne: true },
      },
    },
    {
      $group: {
        _id: '$paymentMethod',
        amount: { $sum: '$netValue' },
        count: { $sum: 1 },
      },
    },
  ]);

  return rows.map((row) => ({
    method: row._id || 'outro',
    amount: round2(row.amount || 0),
    count: row.count || 0,
  }));
}

function mergeProcedures(listA, listB) {
  const map = new Map();
  const keyOf = (row) => row.procedureId || `name:${row.procedureName}`;

  for (const row of listA) {
    map.set(keyOf(row), {
      procedureId: row.procedureId,
      procedureName: row.procedureName,
      qtyA: row.quantidade,
      revenueA: row.faturamentoLiquido,
      commissionA: row.comissao,
      qtyB: 0,
      revenueB: 0,
      commissionB: 0,
    });
  }
  for (const row of listB) {
    const key = keyOf(row);
    const existing = map.get(key);
    if (existing) {
      existing.qtyB = row.quantidade;
      existing.revenueB = row.faturamentoLiquido;
      existing.commissionB = row.comissao;
    } else {
      map.set(key, {
        procedureId: row.procedureId,
        procedureName: row.procedureName,
        qtyA: 0,
        revenueA: 0,
        commissionA: 0,
        qtyB: row.quantidade,
        revenueB: row.faturamentoLiquido,
        commissionB: row.comissao,
      });
    }
  }

  return [...map.values()]
    .map((row) => ({
      ...row,
      deltaQty: row.qtyB - row.qtyA,
      deltaRevenue: round2(row.revenueB - row.revenueA),
      deltaCommission: round2(row.commissionB - row.commissionA),
    }))
    .sort((a, b) => Math.abs(b.deltaRevenue) - Math.abs(a.deltaRevenue));
}

function mergePaymentMethods(listA, listB) {
  const map = new Map();
  for (const row of listA) {
    map.set(row.method, {
      method: row.method,
      amountA: row.amount,
      countA: row.count,
      amountB: 0,
      countB: 0,
    });
  }
  for (const row of listB) {
    const existing = map.get(row.method);
    if (existing) {
      existing.amountB = row.amount;
      existing.countB = row.count;
    } else {
      map.set(row.method, {
        method: row.method,
        amountA: 0,
        countA: 0,
        amountB: row.amount,
        countB: row.count,
      });
    }
  }
  return [...map.values()].sort(
    (a, b) => (b.amountA + b.amountB) - (a.amountA + a.amountB)
  );
}

async function buildSide(userObjectId, period) {
  const [sales, gastos] = await Promise.all([
    aggregateSalesSummary(userObjectId, period.start, period.end),
    aggregateExpensesTotal(userObjectId, period.start, period.end),
  ]);
  return {
    ...sales,
    gastos,
    lucro: round2(sales.faturamentoLiquido - gastos),
  };
}

/**
 * GET /api/reports/period-month-compare
 * ?yearA=&monthA=&yearB=&monthB=&days=5|10|15|30
 * A = mês de referência (comparar com)
 * B = mês principal (analisado)
 * Deltas = B − A (principal em relação à referência)
 */
async function getPeriodMonthCompare(req, res, next) {
  try {
    const userObjectId = new mongoose.Types.ObjectId(scopeUserId(req));
    const days = parseInt(req.query.days, 10);
    const yearA = parseInt(req.query.yearA, 10);
    const monthA = parseInt(req.query.monthA, 10);
    const yearB = parseInt(req.query.yearB, 10);
    const monthB = parseInt(req.query.monthB, 10);

    const periodA = buildFirstNDaysRange(yearA, monthA, days);
    const periodB = buildFirstNDaysRange(yearB, monthB, days);
    assertDistinctMonths(periodA, periodB);

    const [
      sideA,
      sideB,
      proceduresA,
      proceduresB,
      paymentsA,
      paymentsB,
    ] = await Promise.all([
      buildSide(userObjectId, periodA),
      buildSide(userObjectId, periodB),
      aggregateProcedures(userObjectId, periodA.start, periodA.end),
      aggregateProcedures(userObjectId, periodB.start, periodB.end),
      aggregatePaymentMethods(userObjectId, periodA.start, periodA.end),
      aggregatePaymentMethods(userObjectId, periodB.start, periodB.end),
    ]);

    const toPeriodMeta = (p) => ({
      year: p.year,
      month: p.month,
      label: p.label,
      rangeLabel: p.rangeLabel,
      start: p.start.toISOString(),
      end: p.end.toISOString(),
      endDay: p.endDay,
    });

    const filters = {
      days,
      periodA: toPeriodMeta(periodA),
      periodB: toPeriodMeta(periodB),
    };
    const deltas = {
      faturamentoLiquido: buildDelta(sideB.faturamentoLiquido, sideA.faturamentoLiquido),
      quantidadeVendas: buildDelta(sideB.quantidadeVendas, sideA.quantidadeVendas),
      ticketMedio: buildDelta(sideB.ticketMedio, sideA.ticketMedio),
      comissao: buildDelta(sideB.comissao, sideA.comissao),
      lucro: buildDelta(sideB.lucro, sideA.lucro),
      gastos: buildDelta(sideB.gastos, sideA.gastos),
    };
    const procedures = mergeProcedures(proceduresA, proceduresB);
    const paymentMethods = mergePaymentMethods(paymentsA, paymentsB);
    const insights = buildPeriodMonthCompareInsights({
      filters,
      sideA,
      sideB,
      deltas,
      procedures,
      paymentMethods,
    });

    res.json({
      success: true,
      data: {
        filters,
        sideA,
        sideB,
        deltas,
        procedures,
        paymentMethods,
        insights,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    next(error);
  }
}

module.exports = {
  getPeriodMonthCompare,
};
