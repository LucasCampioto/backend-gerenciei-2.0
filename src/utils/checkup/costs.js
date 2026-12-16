const { expenseCostType } = require('../../constants/expenseCategories');
const { round2, pct, variation } = require('./math');

const ANOMALY_RATIO = 1.25;
const ANOMALY_MIN_MONTHLY_DIFF = 100;

/**
 * Média mensal por categoria numa janela de referência, dividindo só pelos
 * meses que tiveram algum gasto (conta nova não gera falso alerta).
 */
function monthlyBaselineByCategory(baselineSummary) {
  const activeMonths = Object.keys(baselineSummary?.byMonth || {}).length;
  if (!activeMonths) return {};
  return Object.fromEntries(
    Object.entries(baselineSummary.byCategory || {}).map(([cat, total]) => [cat, round2(total / activeMonths)])
  );
}

/**
 * @param {object} p
 * @param {ReturnType<import('./dre').buildDre>} p.dre
 * @param {object} p.sales               resumo de vendas (descontosCupom, byMethod)
 * @param {object} p.expenses            summarizeExpenses do período
 * @param {object} [p.previousExpenses]  summarizeExpenses do período anterior
 * @param {Record<string, number>} [p.baseline] média mensal por categoria (6 meses antes)
 * @param {number} p.monthsElapsed       meses do período já iniciados (>= 1)
 */
function buildCostBreakdown({ dre, sales, expenses, previousExpenses, baseline = {}, monthsElapsed }) {
  const months = Math.max(1, monthsElapsed || 1);
  const prevByCat = previousExpenses?.byCategory || {};

  const categorias = Object.entries(expenses?.byCategory || {})
    .map(([categoria, total]) => ({
      categoria,
      tipo: expenseCostType(categoria),
      total: round2(total),
      mensal: round2(total / months),
      pctReceita: pct(total, dre.receita),
      pctGastos: pct(total, dre.gastos),
      anterior: round2(prevByCat[categoria] || 0),
      variacaoPct: variation(total, prevByCat[categoria] || 0),
    }))
    .sort((a, b) => b.total - a.total);

  const anomalias = categorias
    .map((c) => {
      const media = baseline[c.categoria] || 0;
      if (!media) return null;
      const diffMensal = c.mensal - media;
      if (c.mensal < media * ANOMALY_RATIO || diffMensal < ANOMALY_MIN_MONTHLY_DIFF) return null;
      return {
        categoria: c.categoria,
        mensal: c.mensal,
        mediaAnterior: round2(media),
        aumentoPct: variation(c.mensal, media),
        excessoNoPeriodo: round2(diffMensal * months),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.excessoNoPeriodo - a.excessoNoPeriodo);

  const invisiveisTotal = round2(dre.taxas + dre.descontos + dre.comissoes);
  const custosInvisiveis = {
    taxas: dre.taxas,
    descontos: dre.descontos,
    descontosCupom: round2(sales?.descontosCupom || 0),
    comissoes: dre.comissoes,
    total: invisiveisTotal,
    pctFaturamentoBruto: pct(invisiveisTotal, dre.faturamentoBruto),
  };

  const taxasPorForma = (sales?.byMethod || [])
    .map((m) => ({
      forma: m.method || 'não informado',
      receita: round2(m.receita),
      taxas: round2(m.taxas),
      vendas: m.vendas || 0,
      taxaMediaPct: pct(m.taxas, m.receita),
      pctReceita: pct(m.receita, dre.receita),
    }))
    .sort((a, b) => b.receita - a.receita);

  const custoTotalOperacao = dre.gastos + dre.taxas + dre.comissoes;

  return {
    categorias,
    fixo: round2(expenses?.fixo || 0),
    variavel: round2(expenses?.variavel || 0),
    pctFixoReceita: pct(expenses?.fixo || 0, dre.receita),
    gastosMensaisMedios: round2((expenses?.total || 0) / months),
    custosInvisiveis,
    taxasPorForma,
    custoPorAtendimento: dre.vendas ? round2(custoTotalOperacao / dre.vendas) : null,
    anomalias,
  };
}

module.exports = {
  ANOMALY_RATIO,
  ANOMALY_MIN_MONTHLY_DIFF,
  monthlyBaselineByCategory,
  buildCostBreakdown,
};
