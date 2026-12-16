const { round2, round1, pct, variation, ppDiff, clamp } = require('./math');

/** Pontuação linear: `bad` vale 0, `good` vale `max` (funciona com good < bad). */
function linearPoints(value, bad, good, max) {
  if (value == null || !Number.isFinite(value)) return null;
  const ratio = (value - bad) / (good - bad);
  return round1(clamp(ratio, 0, 1) * max);
}

/**
 * Nota de saúde 0-100. Componentes sem dado são ignorados e os pesos
 * restantes reescalados, para não punir quem ainda não tem histórico.
 *
 * @param {object} p
 * @param {object} p.dre             DRE do período
 * @param {object|null} p.previousDre DRE do período anterior comparável
 * @param {object|null} p.clientes   { pctRecorrentes }
 */
function computeHealthScore({ dre, previousDre, clientes }) {
  if (!dre || !dre.receita) return { score: null, status: 'sem_dados', componentes: [] };

  const crescimento = previousDre?.receita ? variation(dre.receita, previousDre.receita) : null;
  const invisiveisPct = pct(dre.taxas + dre.descontos + dre.comissoes, dre.faturamentoBruto);

  const componentes = [
    { id: 'margem', label: 'Margem líquida', peso: 35, valor: dre.margemLiquidaPct, pontos: linearPoints(dre.margemLiquidaPct, 0, 30, 35) },
    { id: 'crescimento', label: 'Crescimento da receita', peso: 20, valor: crescimento, pontos: linearPoints(crescimento, -20, 10, 20) },
    { id: 'peso_gastos', label: 'Peso dos gastos na receita', peso: 20, valor: pct(dre.gastos, dre.receita), pontos: linearPoints(pct(dre.gastos, dre.receita), 90, 40, 20) },
    { id: 'recorrencia', label: 'Clientes que voltaram', peso: 15, valor: clientes?.pctRecorrentes ?? null, pontos: linearPoints(clientes?.pctRecorrentes ?? null, 0, 50, 15) },
    { id: 'custos_invisiveis', label: 'Taxas, descontos e comissões', peso: 10, valor: invisiveisPct, pontos: linearPoints(invisiveisPct, 45, 20, 10) },
  ];

  const valid = componentes.filter((c) => c.pontos != null);
  const pesoTotal = valid.reduce((acc, c) => acc + c.peso, 0);
  if (!pesoTotal) return { score: null, status: 'sem_dados', componentes };

  const pontos = valid.reduce((acc, c) => acc + c.pontos, 0);
  const score = Math.round((pontos / pesoTotal) * 100);
  const status = score >= 75 ? 'saudavel' : score >= 50 ? 'atencao' : 'critico';
  return { score, status, componentes };
}

const SEVERITY_ORDER = { alta: 0, media: 1, baixa: 2 };

const formatBRL = (n) =>
  `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Alertas e pontos positivos por regras determinísticas.
 * Cada item: { id, severity?, title, detail, impactBRL?, ctaPath? }
 */
function buildSignals({ dre, previousDre, lastYearDre, costs, clientes, partial = false }) {
  const alertas = [];
  const positivos = [];
  if (!dre) return { alertas, positivos };

  const recVar = previousDre?.receita ? variation(dre.receita, previousDre.receita) : null;
  const recVarAno = lastYearDre?.receita ? variation(dre.receita, lastYearDre.receita) : null;
  const margemDiff = ppDiff(dre.margemLiquidaPct, previousDre?.margemLiquidaPct ?? null);
  const gastosVar = previousDre?.gastos ? variation(dre.gastos, previousDre.gastos) : null;

  if (dre.receita > 0 && dre.lucro < 0) {
    alertas.push({
      id: 'prejuizo',
      severity: 'alta',
      title: partial ? 'Até agora o período está no prejuízo' : 'Período fechou no prejuízo',
      detail: partial
        ? `Gastos e custos superam a receita em ${formatBRL(-dre.lucro)} até hoje. Gastos fixos do mês costumam entrar antes da receita; acompanhe até o fechamento.`
        : `Gastos e custos superaram a receita em ${formatBRL(-dre.lucro)}.`,
      impactBRL: round2(-dre.lucro),
      ctaPath: '/checkup/custos',
    });
  }

  if (recVar != null && recVar <= -10) {
    alertas.push({
      id: 'receita_caiu',
      severity: recVar <= -25 ? 'alta' : 'media',
      title: `Receita caiu ${Math.abs(recVar)}% em relação ao período anterior`,
      detail: `De ${formatBRL(previousDre.receita)} para ${formatBRL(dre.receita)}.`,
      impactBRL: round2(previousDre.receita - dre.receita),
      ctaPath: '/marketing/reativacao',
    });
  }

  if (margemDiff != null && margemDiff <= -5 && dre.receita > 0) {
    alertas.push({
      id: 'margem_caiu',
      severity: 'media',
      title: `Margem líquida caiu ${Math.abs(margemDiff)} pontos`,
      detail: `Passou de ${previousDre.margemLiquidaPct}% para ${dre.margemLiquidaPct}%.`,
      impactBRL: round2((Math.abs(margemDiff) / 100) * dre.receita),
      ctaPath: '/checkup/resultado',
    });
  }

  for (const a of (costs?.anomalias || []).slice(0, 2)) {
    alertas.push({
      id: `anomalia_${a.categoria}`,
      severity: 'media',
      title: `Gasto com ${a.categoria} acima do normal`,
      detail: `Média de ${formatBRL(a.mensal)}/mês contra ${formatBRL(a.mediaAnterior)}/mês nos 6 meses anteriores (+${a.aumentoPct}%).`,
      impactBRL: a.excessoNoPeriodo,
      ctaPath: '/gastos',
    });
  }

  const taxasPct = pct(dre.taxas, dre.receita);
  if (taxasPct != null && taxasPct > 4) {
    alertas.push({
      id: 'taxas_altas',
      severity: taxasPct > 6 ? 'media' : 'baixa',
      title: `Taxas de pagamento levaram ${taxasPct}% da receita`,
      detail: `${formatBRL(dre.taxas)} ficaram com maquininha e link de pagamento no período.`,
      impactBRL: null,
      ctaPath: '/taxas-pagamento',
    });
  }

  const descontoPct = pct(dre.descontos, dre.faturamentoBruto);
  if (descontoPct != null && descontoPct > 10) {
    alertas.push({
      id: 'descontos_altos',
      severity: 'media',
      title: `Descontos somaram ${descontoPct}% do faturamento bruto`,
      detail: `${formatBRL(dre.descontos)} deixaram de entrar em caixa.`,
      impactBRL: dre.descontos,
      ctaPath: '/marketing/cupons',
    });
  }

  const fixoPct = pct(dre.gastosFixos, dre.receita);
  if (fixoPct != null && fixoPct > 60 && dre.lucro >= 0) {
    alertas.push({
      id: 'fixos_pesados',
      severity: 'media',
      title: `Gastos fixos consomem ${fixoPct}% da receita`,
      detail: 'Pouca folga: uma queda pequena nas vendas já pode virar prejuízo.',
      impactBRL: null,
      ctaPath: '/checkup/custos',
    });
  }

  if (clientes && clientes.ativos >= 10 && clientes.pctRecorrentes != null && clientes.pctRecorrentes < 25) {
    alertas.push({
      id: 'baixa_recorrencia',
      severity: 'baixa',
      title: `Só ${clientes.pctRecorrentes}% dos clientes compraram mais de uma vez`,
      detail: 'A clínica depende muito de clientes novos; trazer a base de volta custa menos.',
      impactBRL: null,
      ctaPath: '/marketing/reativacao',
    });
  }

  if (recVar != null && recVar >= 5) {
    positivos.push({ id: 'receita_cresceu', title: `Receita cresceu ${recVar}% em relação ao período anterior`, detail: `De ${formatBRL(previousDre.receita)} para ${formatBRL(dre.receita)}.` });
  }
  if (recVarAno != null && recVarAno >= 5) {
    positivos.push({ id: 'receita_cresceu_ano', title: `Receita ${recVarAno}% maior que no mesmo período do ano passado`, detail: `Eram ${formatBRL(lastYearDre.receita)}.` });
  }
  if (dre.margemLiquidaPct != null && dre.margemLiquidaPct >= 25) {
    positivos.push({ id: 'margem_boa', title: `Margem líquida de ${dre.margemLiquidaPct}%`, detail: `Sobraram ${formatBRL(dre.lucro)} de cada ${formatBRL(dre.receita)} vendidos.` });
  }
  if (margemDiff != null && margemDiff >= 3) {
    positivos.push({ id: 'margem_subiu', title: `Margem subiu ${margemDiff} pontos`, detail: `Passou de ${previousDre.margemLiquidaPct}% para ${dre.margemLiquidaPct}%.` });
  }
  if (gastosVar != null && gastosVar <= -5) {
    positivos.push({ id: 'gastos_cairam', title: `Gastos ${Math.abs(gastosVar)}% menores`, detail: `De ${formatBRL(previousDre.gastos)} para ${formatBRL(dre.gastos)}.` });
  }
  if (clientes && clientes.ativos >= 10 && clientes.pctRecorrentes >= 40) {
    positivos.push({ id: 'recorrencia_boa', title: `${clientes.pctRecorrentes}% dos clientes voltaram a comprar`, detail: 'Base fiel: bom sinal de satisfação.' });
  }

  // Prejuízo sempre no topo; depois severidade e impacto em R$.
  alertas.sort((a, b) =>
    (Number(b.id === 'prejuizo') - Number(a.id === 'prejuizo'))
    || (SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    || ((b.impactBRL || 0) - (a.impactBRL || 0))
  );

  return { alertas: alertas.slice(0, 6), positivos: positivos.slice(0, 6) };
}

module.exports = { linearPoints, computeHealthScore, buildSignals, formatBRL };
