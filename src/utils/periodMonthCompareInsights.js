const { isCourseProcedure } = require('./winningMonthsFacts');

function absPercent(delta) {
  return Math.abs(Number(delta?.percent || 0));
}

function significant(delta, threshold = 8) {
  return absPercent(delta) >= threshold;
}

function formatPct(n) {
  const v = Math.abs(Number(n) || 0);
  return `${v % 1 === 0 ? v : v.toFixed(1)}%`;
}

function formatMoney(n) {
  const v = Number(n) || 0;
  return v.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  });
}

/**
 * Insights do comparativo de período — foco em vendas, faturamento e procedimentos.
 * Sem alinhamento com playbook comercial.
 *
 * sideB = mês principal | sideA = referência | deltas = B − A
 */
function buildPeriodMonthCompareInsights({
  filters,
  sideA,
  sideB,
  deltas,
  procedures = [],
  paymentMethods = [],
} = {}) {
  const labelPrincipal = filters?.periodB?.label || 'mês principal';
  const labelRef = filters?.periodA?.label || 'mês de referência';
  const days = filters?.days || 0;

  const revDelta = deltas?.faturamentoLiquido || { percent: 0, absolute: 0 };
  const qtyDelta = deltas?.quantidadeVendas || { percent: 0, absolute: 0 };
  const ticketDelta = deltas?.ticketMedio || { percent: 0, absolute: 0 };
  const lucroDelta = deltas?.lucro || { percent: 0, absolute: 0 };
  const gastosDelta = deltas?.gastos || { percent: 0, absolute: 0 };
  const comissaoDelta = deltas?.comissao || { percent: 0, absolute: 0 };

  const winner =
    (revDelta.percent || 0) > 3
      ? 'principal'
      : (revDelta.percent || 0) < -3
        ? 'reference'
        : 'tie';

  const drivers = [];
  if (significant(qtyDelta)) drivers.push('volume');
  if (significant(ticketDelta)) drivers.push('ticket');
  if (significant(gastosDelta, 12)) drivers.push('gastos');
  if (significant(comissaoDelta, 12)) drivers.push('comissao');

  const clientProcs = (procedures || []).filter(
    (p) => !isCourseProcedure({ procedureName: p.procedureName })
  );

  const lostInPrincipal = clientProcs
    .filter((p) => (p.revenueA || 0) > 0 && (p.deltaRevenue || 0) < 0)
    .slice()
    .sort((a, b) => (a.deltaRevenue || 0) - (b.deltaRevenue || 0))
    .slice(0, 3);

  const gainedInPrincipal = clientProcs
    .filter((p) => (p.deltaRevenue || 0) > 0)
    .slice()
    .sort((a, b) => (b.deltaRevenue || 0) - (a.deltaRevenue || 0))
    .slice(0, 3);

  const topByRevenuePrincipal = clientProcs
    .slice()
    .sort((a, b) => (b.revenueB || 0) - (a.revenueB || 0))
    .filter((p) => (p.revenueB || 0) > 0)
    .slice(0, 3);

  const topByRevenueRef = clientProcs
    .slice()
    .sort((a, b) => (b.revenueA || 0) - (a.revenueA || 0))
    .filter((p) => (p.revenueA || 0) > 0)
    .slice(0, 3);

  const totalRevPrincipal = Number(sideB?.faturamentoLiquido || 0);
  const concentration = topByRevenuePrincipal.length && totalRevPrincipal > 0
    ? topByRevenuePrincipal.reduce((s, p) => s + (p.revenueB || 0), 0) / totalRevPrincipal
    : 0;

  const paymentShift = (paymentMethods || [])
    .map((p) => ({
      method: p.method || 'outro',
      delta: (p.amountB || 0) - (p.amountA || 0),
      amountA: p.amountA || 0,
      amountB: p.amountB || 0,
    }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  const items = [];
  const push = (partial) => {
    items.push({
      id: partial.id || `ins-${items.length + 1}`,
      severity: partial.severity || 'info',
      kind: partial.kind || 'diagnosis',
      title: partial.title,
      detail: partial.detail,
      ctaPath: partial.ctaPath || '',
      ctaLabel: partial.ctaLabel || '',
    });
  };

  if (!sideB?.quantidadeVendas && !sideA?.quantidadeVendas) {
    return {
      summary: {
        headline: 'Sem vendas nos dois períodos para gerar insights',
        winner: 'tie',
        drivers: [],
        source: 'heuristic',
      },
      items: [{
        id: 'empty',
        severity: 'info',
        kind: 'diagnosis',
        title: 'Ainda sem dados de venda nesta janela',
        detail: 'Registre vendas ou amplie o recorte de dias para comparar com mais confiança.',
      }],
    };
  }

  // --- Headline ---
  if (winner === 'tie') {
    push({
      id: 'headline',
      severity: 'info',
      kind: 'diagnosis',
      title: `Faturamento semelhante: ${labelPrincipal} ≈ ${labelRef}`,
      detail:
        `Nos primeiros ${days} dias, o faturamento líquido ficou no mesmo patamar `
        + `(${formatMoney(sideB.faturamentoLiquido)} vs ${formatMoney(sideA.faturamentoLiquido)}). `
        + 'Vale olhar se volume e ticket se compensaram entre si.',
    });
  } else if (winner === 'principal') {
    push({
      id: 'headline',
      severity: 'positive',
      kind: 'diagnosis',
      title: `${labelPrincipal} faturou ${formatPct(revDelta.percent)} a mais que ${labelRef}`,
      detail:
        `Diferença de ${formatMoney(revDelta.absolute)} nos primeiros ${days} dias `
        + `(${formatMoney(sideB.faturamentoLiquido)} vs ${formatMoney(sideA.faturamentoLiquido)}).`,
    });
  } else {
    push({
      id: 'headline',
      severity: absPercent(revDelta) >= 20 ? 'critical' : 'warning',
      kind: 'diagnosis',
      title: `${labelPrincipal} faturou ${formatPct(revDelta.percent)} a menos que ${labelRef}`,
      detail:
        `Diferença de ${formatMoney(Math.abs(revDelta.absolute))} nos primeiros ${days} dias `
        + `(${formatMoney(sideB.faturamentoLiquido)} vs ${formatMoney(sideA.faturamentoLiquido)}).`,
    });
  }

  const behind = winner === 'reference';
  const ahead = winner === 'principal';

  // --- Volume / ticket drivers ---
  if (significant(qtyDelta) && significant(ticketDelta)
    && Math.sign(qtyDelta.percent) !== Math.sign(ticketDelta.percent)
    && Math.sign(qtyDelta.percent) !== 0) {
    const qtyUp = qtyDelta.percent > 0;
    push({
      id: 'driver-tradeoff',
      severity: 'info',
      kind: 'driver',
      title: qtyUp
        ? 'Mais vendas, mas ticket médio menor'
        : 'Menos vendas, porém ticket médio maior',
      detail: qtyUp
        ? `Quantidade subiu ${formatPct(qtyDelta.percent)} e ticket caiu ${formatPct(ticketDelta.percent)}. O caixa reflete esse equilíbrio.`
        : `Quantidade caiu ${formatPct(qtyDelta.percent)} e ticket subiu ${formatPct(ticketDelta.percent)}. O mix ficou mais “caro” por venda.`,
    });
  } else if (significant(qtyDelta)
    && (!significant(ticketDelta) || absPercent(qtyDelta) >= absPercent(ticketDelta))) {
    push({
      id: qtyDelta.percent < 0 ? 'driver-volume-down' : 'driver-volume-up',
      severity: qtyDelta.percent < 0 ? (behind ? 'warning' : 'info') : 'positive',
      kind: 'driver',
      title: qtyDelta.percent < 0
        ? `Volume de vendas caiu ${formatPct(qtyDelta.percent)}`
        : `Volume de vendas subiu ${formatPct(qtyDelta.percent)}`,
      detail:
        `${sideB.quantidadeVendas} vendas em ${labelPrincipal} vs ${sideA.quantidadeVendas} em ${labelRef} `
        + `(Δ ${qtyDelta.absolute > 0 ? '+' : ''}${qtyDelta.absolute}). `
        + (qtyDelta.percent < 0
          ? 'A diferença de faturamento veio sobretudo da quantidade de atendimentos fechados.'
          : 'A quantidade de fechamentos foi o principal motor do faturamento neste recorte.'),
    });
  } else if (significant(ticketDelta)) {
    push({
      id: ticketDelta.percent < 0 ? 'driver-ticket-down' : 'driver-ticket-up',
      severity: ticketDelta.percent < 0 ? (behind ? 'warning' : 'info') : 'positive',
      kind: 'driver',
      title: ticketDelta.percent < 0
        ? `Ticket médio caiu ${formatPct(ticketDelta.percent)}`
        : `Ticket médio subiu ${formatPct(ticketDelta.percent)}`,
      detail:
        `${formatMoney(sideB.ticketMedio)} por venda em ${labelPrincipal} vs ${formatMoney(sideA.ticketMedio)} em ${labelRef}. `
        + (ticketDelta.percent < 0
          ? 'Cada fechamento gerou menos receita média — o mix ficou mais barato ou com menos complementos.'
          : 'Cada fechamento gerou mais receita média — o mix ou o valor por atendimento melhorou.'),
    });
  }

  if (behind && significant(qtyDelta) && qtyDelta.percent < 0
    && significant(ticketDelta) && ticketDelta.percent < 0) {
    push({
      id: 'driver-both-down',
      severity: 'critical',
      kind: 'driver',
      title: 'Volume e ticket caíram ao mesmo tempo',
      detail:
        `Vendas ${formatPct(qtyDelta.percent)} e ticket ${formatPct(ticketDelta.percent)} abaixo de ${labelRef}. `
        + 'O buraco no faturamento tem duas frentes: menos fechamentos e menor valor médio por venda.',
    });
  }

  // --- Procedures that pulled revenue ---
  if (gainedInPrincipal.length) {
    const parts = gainedInPrincipal.map(
      (p) => `${p.procedureName} (${formatMoney(p.deltaRevenue)})`
    );
    push({
      id: 'mix-gain',
      severity: ahead ? 'positive' : 'info',
      kind: 'mix',
      title: ahead
        ? 'Procedimentos que mais puxaram o faturamento do principal'
        : 'Procedimentos que cresceram mesmo com o principal atrás',
      detail: `Maiores ganhos de receita vs ${labelRef}: ${parts.join('; ')}.`,
    });
  }

  if (lostInPrincipal.length) {
    const parts = lostInPrincipal.map(
      (p) => `${p.procedureName} (${formatMoney(p.deltaRevenue)})`
    );
    push({
      id: 'mix-lost',
      severity: behind ? 'warning' : 'info',
      kind: 'mix',
      title: behind
        ? 'Procedimentos que mais derrubaram a receita vs a referência'
        : 'Procedimentos que perderam receita no principal',
      detail: `Maiores quedas vs ${labelRef}: ${parts.join('; ')}.`,
    });
  }

  if (topByRevenuePrincipal.length) {
    const share = Math.round(concentration * 100);
    const names = topByRevenuePrincipal.map((p) => p.procedureName).join(', ');
    push({
      id: 'mix-concentration',
      severity: share >= 70 ? 'warning' : 'info',
      kind: 'mix',
      title: share >= 70
        ? `Alta concentração: top 3 procedimentos = ${share}% do faturamento`
        : `Top procedimentos(s) de ${labelPrincipal}`,
      detail:
        share >= 70
          ? `${names} concentram ${share}% da receita do principal. Dependência alta de poucos itens.`
          : `Maiores receitas em ${labelPrincipal}: ${names}.`,
    });
  }

  if (topByRevenueRef.length && behind) {
    const names = topByRevenueRef.map((p) => p.procedureName).join(', ');
    push({
      id: 'mix-ref-leaders',
      severity: 'info',
      kind: 'mix',
      title: `O que mais gerou receita em ${labelRef}`,
      detail:
        `Líderes de faturamento na referência: ${names}. Compare com o mix atual para ver o que deixou de aparecer.`,
    });
  }

  // --- Payment ---
  if (paymentShift[0] && Math.abs(paymentShift[0].delta) > 0
    && (Math.abs(paymentShift[0].delta) / Math.max(sideA.faturamentoLiquido || 1, 1)) >= 0.08) {
    const top = paymentShift[0];
    push({
      id: 'payment-shift',
      severity: 'info',
      kind: 'payment',
      title: `Forma de pagamento com maior variação: ${top.method}`,
      detail:
        `${formatMoney(top.amountB)} em ${labelPrincipal} vs ${formatMoney(top.amountA)} em ${labelRef} `
        + `(Δ ${formatMoney(top.delta)}).`,
    });
  }

  // --- Costs / margin ---
  if (significant(gastosDelta, 12)) {
    push({
      id: 'cost-gastos',
      severity: gastosDelta.percent > 0 && (behind || lucroDelta.percent < 0) ? 'warning' : 'info',
      kind: 'cost',
      title: gastosDelta.percent > 0
        ? `Gastos subiram ${formatPct(gastosDelta.percent)}`
        : `Gastos caíram ${formatPct(gastosDelta.percent)}`,
      detail:
        `${formatMoney(sideB.gastos)} em ${labelPrincipal} vs ${formatMoney(sideA.gastos)} em ${labelRef}. `
        + (gastosDelta.percent > 0 && revDelta.percent <= 0
          ? 'Custos cresceram sem o faturamento acompanhar.'
          : gastosDelta.percent > 0
            ? 'Custos cresceram — confira se o lucro acompanhou a receita.'
            : 'Custos menores na mesma janela.'),
    });
  }

  if (significant(lucroDelta, 10)) {
    push({
      id: 'cost-lucro',
      severity: lucroDelta.percent < 0 ? 'warning' : 'positive',
      kind: 'cost',
      title: lucroDelta.percent < 0
        ? `Lucro caiu ${formatPct(lucroDelta.percent)}`
        : `Lucro subiu ${formatPct(lucroDelta.percent)}`,
      detail:
        `${formatMoney(sideB.lucro)} em ${labelPrincipal} vs ${formatMoney(sideA.lucro)} em ${labelRef}.`,
    });
  }

  if (significant(comissaoDelta, 15) && comissaoDelta.percent > 0
    && (revDelta.percent || 0) <= (comissaoDelta.percent || 0)) {
    push({
      id: 'cost-comissao',
      severity: 'info',
      kind: 'cost',
      title: `Comissão subiu ${formatPct(comissaoDelta.percent)}`,
      detail:
        'A comissão cresceu na mesma faixa (ou mais) que o faturamento — a margem por venda pode ter apertado.',
    });
  }

  const severityOrder = { critical: 0, warning: 1, info: 2, positive: 3 };
  // Keep headline first, then by severity
  const headline = items.find((i) => i.id === 'headline');
  const rest = items.filter((i) => i.id !== 'headline')
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
  const ordered = headline ? [headline, ...rest] : rest;

  return {
    summary: {
      headline: headline?.title || `Comparativo ${labelPrincipal} vs ${labelRef}`,
      winner,
      drivers,
      source: 'heuristic',
      labelPrincipal,
      labelRef,
      days,
    },
    items: ordered.slice(0, 8),
  };
}

module.exports = {
  buildPeriodMonthCompareInsights,
};
