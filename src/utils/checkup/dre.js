const { round2, round1, pct, sum } = require('./math');

/**
 * @typedef {Object} SalesSummary
 * @property {number} receita        soma de Sale.totalValue (já sem desconto)
 * @property {number} descontos      soma de Sale.discount
 * @property {number} descontosCupom desconto das vendas com cupom
 * @property {number} taxas          soma de Sale.paymentFeeValue
 * @property {number} comissoes      soma de Sale.commissionValue
 * @property {number} vendas         quantidade de vendas
 */

const EMPTY_SALES = Object.freeze({
  receita: 0, descontos: 0, descontosCupom: 0, taxas: 0, comissoes: 0, vendas: 0,
});

/**
 * DRE simplificada.
 *   Faturamento bruto (antes do desconto)
 *   (-) descontos              = Receita
 *   (-) taxas de pagamento
 *   (-) comissões
 *   (-) gastos variáveis       = Margem de contribuição
 *   (-) gastos fixos           = Lucro
 *
 * @param {SalesSummary} sales
 * @param {{ total: number, fixo: number, variavel: number }} expenses
 */
function buildDre(sales, expenses) {
  const s = { ...EMPTY_SALES, ...(sales || {}) };
  const e = { total: 0, fixo: 0, variavel: 0, ...(expenses || {}) };

  const receita = round2(s.receita);
  const descontos = round2(s.descontos);
  const faturamentoBruto = round2(receita + descontos);
  const taxas = round2(s.taxas);
  const comissoes = round2(s.comissoes);
  const gastosVariaveis = round2(e.variavel);
  const gastosFixos = round2(e.fixo);
  const margemContribuicao = round2(receita - taxas - comissoes - gastosVariaveis);
  const lucro = round2(margemContribuicao - gastosFixos);

  return {
    faturamentoBruto,
    descontos,
    receita,
    taxas,
    comissoes,
    gastosVariaveis,
    margemContribuicao,
    gastosFixos,
    gastos: round2(e.total),
    lucro,
    vendas: s.vendas || 0,
    ticketMedio: s.vendas ? round2(receita / s.vendas) : 0,
    margemContribuicaoPct: pct(margemContribuicao, receita),
    margemLiquidaPct: pct(lucro, receita),
    // Percentuais prontos para a IA não precisar calcular.
    descontosPctBruto: pct(descontos, faturamentoBruto),
    taxasPctReceita: pct(taxas, receita),
    comissoesPctReceita: pct(comissoes, receita),
    gastosPctReceita: pct(e.total, receita),
  };
}

/**
 * Faturamento mensal necessário para lucro zero.
 * Gastos fixos do mês / (fração da receita que sobra após custos variáveis).
 * null quando a margem de contribuição é zero ou negativa (não há ponto de equilíbrio).
 */
function breakEvenMonthlyRevenue(dre, monthsCount) {
  if (!dre.receita || !monthsCount) return null;
  const contributionRatio = dre.margemContribuicao / dre.receita;
  if (contributionRatio <= 0) return null;
  return round2(dre.gastosFixos / monthsCount / contributionRatio);
}

/**
 * Série mensal (receita, gastos, lucro, margem) e a margem média do período.
 * @param {string[]} months  `YYYY-MM` em ordem
 * @param {Record<string, SalesSummary>} salesByMonth
 * @param {{ byMonth: Record<string, number>, byMonthCategory?: Record<string, Record<string, number>> }} expensesSummary
 * @param {(category: string) => 'fixo'|'variavel'} costTypeOf
 */
function buildMonthlySeries(months, salesByMonth, expensesSummary, costTypeOf) {
  const series = months.map((month) => {
    const sales = salesByMonth?.[month] || EMPTY_SALES;
    const cats = expensesSummary?.byMonthCategory?.[month] || {};
    let fixo = 0;
    let variavel = 0;
    for (const [category, value] of Object.entries(cats)) {
      if (costTypeOf(category) === 'variavel') variavel += value;
      else fixo += value;
    }
    const dre = buildDre(sales, { total: fixo + variavel, fixo, variavel });
    return {
      month,
      receita: dre.receita,
      gastos: dre.gastos,
      lucro: dre.lucro,
      margemLiquidaPct: dre.margemLiquidaPct,
      vendas: dre.vendas,
    };
  });

  const withRevenue = series.filter((m) => m.receita > 0 && m.margemLiquidaPct != null);
  const margemMediaPct = withRevenue.length
    ? round1(sum(withRevenue.map((m) => m.margemLiquidaPct)) / withRevenue.length)
    : null;

  let best = null;
  let worst = null;
  for (const m of withRevenue) {
    if (!best || m.lucro > best.lucro) best = m;
    if (!worst || m.lucro < worst.lucro) worst = m;
  }

  return {
    series,
    margemMediaPct,
    melhorMes: best ? best.month : null,
    piorMes: worst ? worst.month : null,
  };
}

module.exports = { EMPTY_SALES, buildDre, breakEvenMonthlyRevenue, buildMonthlySeries };
