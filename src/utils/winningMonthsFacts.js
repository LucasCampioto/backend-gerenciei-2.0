const MONTH_LABELS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function pct(part, whole) {
  if (!whole) return 0;
  return round2((part / whole) * 100);
}

function monthLabel(year, month) {
  return `${MONTH_LABELS[month - 1] || month}/${year}`;
}

function monthKey(year, month) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function parseMonthKey(key) {
  const [y, m] = String(key).split('-').map(Number);
  return { year: y, month: m };
}

/**
 * Cursos são para profissionais da área — fora do playbook de ticket alto para cliente.
 */
function isCourseProcedure(proc = {}) {
  if (proc.category === 'cursos') return true;
  const name = String(proc.procedureName || proc.name || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  if (!name) return false;
  return (
    /\bcurso(s)?\b/.test(name)
    || /\bworkshop\b/.test(name)
    || /\bimersao\b/.test(name)
    || /\bmentoria\b/.test(name)
    || /\bcapacitacao\b/.test(name)
    || /\btreinamento\b/.test(name)
    || /para profissionais/.test(name)
    || /profissional(es)? da area/.test(name)
  );
}

function filterClientFacingProcedures(procedures) {
  return (procedures || []).filter((p) => !isCourseProcedure(p));
}

/**
 * Rank months by faturamentoLiquido desc.
 * Analyzes top 4–5 months; displayTop is the first 3 for listing in UI.
 */
function rankMonths(summaries, { analyzeN = 5, displayN = 3, contrastN = 3 } = {}) {
  const withSales = (summaries || [])
    .filter((s) => (s.quantidadeVendas || 0) > 0 || (s.faturamentoLiquido || 0) > 0)
    .slice()
    .sort((a, b) => (b.faturamentoLiquido || 0) - (a.faturamentoLiquido || 0));

  const analyzeCount = Math.min(Math.max(analyzeN, 4), 5, withSales.length);
  const analyzed = withSales.slice(0, analyzeCount);
  const displayTop = analyzed.slice(0, Math.min(displayN, analyzed.length));
  const analyzedKeys = new Set(analyzed.map((s) => s.key));
  const rest = withSales.filter((s) => !analyzedKeys.has(s.key));
  const contrast = rest
    .slice()
    .sort((a, b) => (a.faturamentoLiquido || 0) - (b.faturamentoLiquido || 0))
    .slice(0, Math.min(contrastN, rest.length));

  return { top: analyzed, displayTop, contrast, allWithSales: withSales };
}

/**
 * Infer qualitative pattern keys from drivers (no currency in labels).
 * highTicketProcedureNames = âncoras de ticket (nunca procedimentos baratos por volume).
 */
function inferPatternSignals(diff, topMonths = [], combinedProcedures = null) {
  const drivers = diff?.drivers || [];
  const signals = [];
  const byKey = Object.fromEntries(drivers.map((d) => [d.key, d]));

  const ticketUp = (byKey.ticketMedio?.percent || 0) > 15 || (byKey.pctHighTicket?.percent || 0) > 20;
  const volumeUp = (byKey.quantidadeVendas?.percent || 0) > 15;
  const upsellUp = (byKey.pctUpsellRevenue?.absolute || 0) > 2;
  const reactUp = (byKey.pctReactivationRevenue?.absolute || 0) > 1;
  const returningUp = (byKey.pctReturningClients?.percent || 0) > 10;
  const newUp = (byKey.pctNewClients?.percent || 0) > 10;

  if (ticketUp) signals.push('high_ticket');
  if (volumeUp) signals.push('high_volume');
  if (upsellUp) signals.push('upsell');
  if (reactUp) signals.push('reactivation');
  if (returningUp) signals.push('returning_base');
  if (newUp) signals.push('new_clients');

  const merged = combinedProcedures?.length
    ? combinedProcedures
    : mergeProcedureMaps(topMonths);
  const highTicketAnchors = pickHighTicketAnchors(merged, { limit: 5 });
  const volumeLeaders = pickVolumeLeaders(merged, { limit: 5 });

  return {
    signals: signals.slice(0, 4),
    /** @deprecated use highTicketProcedureNames for ticket actions */
    topProcedureNames: highTicketAnchors.map((p) => p.procedureName),
    highTicketProcedureNames: highTicketAnchors.map((p) => p.procedureName),
    highTicketAnchors,
    volumeProcedureNames: volumeLeaders.map((p) => p.procedureName),
  };
}

/**
 * Procedimentos âncora de ticket alto nos meses bons.
 * Filtra pela mediana de ticket entre os vendidos e ordena por ticketMedio (não por volume).
 * Assim henna/design barato não entra só porque vendeu muitas unidades.
 */
function pickHighTicketAnchors(procedures, { limit = 5 } = {}) {
  const list = filterClientFacingProcedures(procedures)
    .map((p) => {
      const quantidade = Number(p.quantidade || 0);
      const revenue = Number(p.revenue || 0);
      const ticketMedio = Number(
        p.ticketMedio
        || (quantidade > 0 ? revenue / quantidade : 0)
      );
      return {
        procedureId: p.procedureId || null,
        procedureName: p.procedureName || '',
        quantidade,
        revenue: round2(revenue),
        ticketMedio: round2(ticketMedio),
      };
    })
    .filter((p) => p.procedureName && p.ticketMedio > 0);

  if (!list.length) return [];

  const tickets = list.map((p) => p.ticketMedio).sort((a, b) => a - b);
  const median = percentileSorted(tickets, 50);
  const p66 = percentileSorted(tickets, 66);

  // Estritamente acima da mediana (e preferencialmente no terço superior).
  // Evita incluir henna/design barato quando a mediana cai no ticket baixo/médio.
  let high = list.filter((p) => p.ticketMedio > median);
  if (high.length < 2) {
    high = list.filter((p) => p.ticketMedio >= p66 && p.ticketMedio > median * 0.9);
  }
  if (high.length < 2) {
    high = list
      .slice()
      .sort((a, b) => b.ticketMedio - a.ticketMedio || b.revenue - a.revenue)
      .filter((p) => p.ticketMedio > median || p.ticketMedio >= p66);
  }
  high.sort((a, b) => b.ticketMedio - a.ticketMedio || b.revenue - a.revenue);

  // Último recurso: top por ticket, excluindo o quartil mais barato
  if (!high.length) {
    const p25 = percentileSorted(tickets, 25);
    high = list
      .filter((p) => p.ticketMedio > p25)
      .sort((a, b) => b.ticketMedio - a.ticketMedio || b.revenue - a.revenue);
  }

  return high.slice(0, limit);
}

/** Líderes por volume (quantidade) — uso só em padrões de volume, não de ticket. */
function pickVolumeLeaders(procedures, { limit = 5 } = {}) {
  return filterClientFacingProcedures(procedures)
    .filter((p) => p.procedureName && (p.quantidade || 0) > 0)
    .slice()
    .sort((a, b) => (b.quantidade || 0) - (a.quantidade || 0) || (b.revenue || 0) - (a.revenue || 0))
    .slice(0, limit);
}

function mergeProcedureMaps(monthDetailsList) {
  const map = new Map();
  for (const month of monthDetailsList) {
    for (const p of filterClientFacingProcedures(month.procedures || [])) {
      const key = p.procedureId || `name:${p.procedureName}`;
      const existing = map.get(key) || {
        procedureId: p.procedureId,
        procedureName: p.procedureName,
        quantidade: 0,
        revenue: 0,
      };
      existing.quantidade += p.quantidade || 0;
      existing.revenue = round2(existing.revenue + (p.revenue || 0));
      map.set(key, existing);
    }
  }
  return [...map.values()]
    .map((p) => ({
      ...p,
      ticketMedio: p.quantidade > 0 ? round2(p.revenue / p.quantidade) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);
}

function percentileSorted(sortedAsc, p) {
  if (!sortedAsc.length) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.floor((p / 100) * (sortedAsc.length - 1)))
  );
  return sortedAsc[idx];
}

function classifyTicketBand(value, p33, p66) {
  const v = Number(value || 0);
  if (v <= p33) return 'low';
  if (v <= p66) return 'mid';
  return 'high';
}

function emptyTicketBands() {
  return {
    low: { count: 0, revenue: 0 },
    mid: { count: 0, revenue: 0 },
    high: { count: 0, revenue: 0 },
  };
}

function avgOf(rows, field) {
  if (!rows.length) return 0;
  const sum = rows.reduce((acc, r) => acc + Number(r[field] || 0), 0);
  return round2(sum / rows.length);
}

function sumOf(rows, field) {
  return round2(rows.reduce((acc, r) => acc + Number(r[field] || 0), 0));
}

/**
 * Build average profile + driver list comparing top vs contrast months.
 */
function buildContrastDiff(topMonths, contrastMonths) {
  const fields = [
    { key: 'faturamentoLiquido', label: 'Faturamento líquido', higherIsBetter: true },
    { key: 'ticketMedio', label: 'Ticket médio', higherIsBetter: true },
    { key: 'quantidadeVendas', label: 'Quantidade de vendas', higherIsBetter: true },
    { key: 'pctNewClients', label: '% clientes novos', higherIsBetter: true },
    { key: 'pctReturningClients', label: '% clientes recorrentes', higherIsBetter: true },
    { key: 'pctUpsellRevenue', label: '% receita upsell', higherIsBetter: true },
    { key: 'pctReactivationRevenue', label: '% receita reativação', higherIsBetter: true },
    { key: 'pctHighTicket', label: '% vendas ticket alto', higherIsBetter: true },
    { key: 'comissao', label: 'Comissão', higherIsBetter: false },
  ];

  const drivers = fields.map((f) => {
    const topAvg = avgOf(topMonths, f.key);
    const contrastAvg = avgOf(contrastMonths, f.key);
    const absolute = round2(topAvg - contrastAvg);
    const percent = contrastAvg === 0
      ? (topAvg > 0 ? 100 : 0)
      : round2(((topAvg - contrastAvg) / Math.abs(contrastAvg)) * 100);
    return {
      key: f.key,
      label: f.label,
      topAvg,
      contrastAvg,
      absolute,
      percent,
      higherIsBetter: f.higherIsBetter,
      contributionScore: Math.abs(absolute),
    };
  }).sort((a, b) => b.contributionScore - a.contributionScore);

  return {
    topAvgRevenue: avgOf(topMonths, 'faturamentoLiquido'),
    contrastAvgRevenue: avgOf(contrastMonths, 'faturamentoLiquido'),
    drivers,
  };
}

function buildFallbackPlaybook(facts) {
  const display = facts.displayTopMonths || facts.topMonths || [];
  const analyzed = facts.topMonths || display;
  const contrast = facts.contrastMonths || [];
  const combined = facts.topProceduresCombined || mergeProcedureMaps(analyzed);
  const {
    signals,
    highTicketProcedureNames,
  } = inferPatternSignals(facts.diff, analyzed, combined);
  const topLabels = display.map((m) => m.label).join(', ') || 'os melhores meses';
  const weakLabels = contrast.map((m) => m.label).join(', ') || 'os meses mais fracos';
  const procHint = highTicketProcedureNames.length
    ? highTicketProcedureNames.slice(0, 3).join(', ')
    : 'procedimentos estéticos de maior valor';

  const patternParts = [];
  if (signals.includes('high_ticket') && signals.includes('high_volume')) {
    patternParts.push(
      `Analisando ${topLabels}, o salto veio de um mix: mais atendimentos e, ao mesmo tempo, `
      + `ticket mais alto — com peso em ${procHint}, que normalmente elevam o valor da venda.`
    );
  } else if (signals.includes('high_ticket')) {
    patternParts.push(
      `Nos meses fortes (${topLabels}), o padrão dominante foi ticket mais alto: `
      + `mais vendas de procedimentos estéticos de maior valor (como ${procHint}), `
      + `em vez de depender só de volume de procedimentos baratos.`
    );
  } else if (signals.includes('high_volume')) {
    patternParts.push(
      `Foi identificado um padrão de aumento na quantidade de procedimentos em ${topLabels}, `
      + `elevando o faturamento pela cadência de atendimentos — não só por um procedimento isolado.`
    );
  } else {
    patternParts.push(
      `Comparando ${topLabels} com ${weakLabels}, o que se destaca é a combinação de mix de `
      + `procedimentos e origem das vendas — o mês bom não foi “sorte”, foi padrão repetível.`
    );
  }

  if (signals.includes('upsell')) {
    patternParts.push(
      'Outro ponto: nesses meses o upsell na agenda apareceu com mais força, '
      + 'somando complementos ao atendimento já marcado.'
    );
  }
  if (signals.includes('reactivation') || signals.includes('returning_base')) {
    patternParts.push(
      'Também houve retorno da base já existente (reativação / clientes recorrentes), '
      + 'não só entrada de leads novos.'
    );
  }
  if (signals.includes('new_clients')) {
    patternParts.push(
      'Houve entrada relevante de clientes novos — o funil de aquisição estava alimentando o caixa.'
    );
  }

  const whatGood = [
    ...patternParts,
    `Em ${weakLabels} esses mesmos movimentos aparecem mais fracos ou ausentes.`,
  ];

  const whatWeak = [
    `Em ${weakLabels} o padrão oposto aparece: menos consistência no mix que sustentou os meses bons.`,
    'Copiar só “fazer mais do mesmo” sem repetir o mecanismo (ticket, volume, upsell ou base) não replica o resultado.',
  ];

  const actions = [];
  const pushAction = (partial) => {
    actions.push({
      localId: `fb-${actions.length + 1}`,
      type: partial.type,
      title: partial.title,
      rationale: partial.rationale,
      expectedImpact: partial.expectedImpact || 'Alinha a operação ao padrão que já funcionou',
      priority: 90 - actions.length * 10,
      payload: partial.payload || {},
      hrefHint: partial.hrefHint || '',
    });
  };

  if (signals.includes('upsell')) {
    pushAction({
      type: 'upsell_focus',
      title: 'Repetir o hábito de upsell em toda a agenda',
      rationale:
        'O padrão dos meses bons inclui upsell na agenda. Ofereça complemento coerente com o atendimento marcado — não a âncora cara em cima do ticket baixo.',
      payload: { upsellMode: 'contextual' },
      hrefHint: '/',
    });
  }

  if (signals.includes('high_ticket') || highTicketProcedureNames.length) {
    pushAction({
      type: 'procedure_push',
      title: `Usar âncoras em campanha/leads (${highTicketProcedureNames.slice(0, 2).join(' / ') || 'estéticos'})`,
      rationale:
        'Âncoras de ticket alto puxam campanha, promoção e captura de leads. Não são upsell de design/henna barato.',
      payload: {
        procedureNames: highTicketProcedureNames.slice(0, 5),
        useFor: ['campaign', 'promotion', 'lead_capture'],
      },
      hrefHint: '/marketing/whatsapp-campanhas',
    });
  }

  if (signals.includes('reactivation') || signals.includes('returning_base') || !signals.length) {
    pushAction({
      type: 'reactivation_focus',
      title: 'Reativar a base com o ângulo dos meses vencedores',
      rationale:
        'Parte do padrão veio de clientes que já conheciam a clínica; reativar a base recupera esse motor.',
      payload: { segment: 'no_sales', angle: 'retorno_com_prova', objective: 'reactivate' },
      hrefHint: '/marketing/reativacao',
    });
  }

  if (signals.includes('new_clients') || signals.includes('high_volume')) {
    pushAction({
      type: 'journey_batch',
      title: 'Acelerar a fila da jornada comercial esta semana',
      rationale:
        'Quando o padrão inclui volume ou leads novos, a cadência de contatos é o que transforma interesse em venda.',
      payload: { limit: 10, type: 'stale_lead' },
      hrefHint: '/jornada',
    });
  }

  // WhatsApp só se NÃO houver reativação (evita ação duplicada com a mesma lista)
  const hasReactivation = actions.some((a) => a.type === 'reactivation_focus');
  if (!hasReactivation) {
    pushAction({
      type: 'whatsapp_campaign_draft',
      title: 'Criar rascunho de WhatsApp alinhado ao padrão identificado',
      rationale:
        'Materializa a narrativa do padrão (ticket, volume ou base) em mensagem aprovável — sem disparo automático.',
      payload: {
        objective: 'increase_sales',
        title: 'Campanha do padrão vencedor',
        reason: patternParts[0] || 'Replicar o padrão dos meses fortes',
        procedureNames: highTicketProcedureNames.slice(0, 3),
      },
      hrefHint: '/marketing/whatsapp-campanhas',
    });
  }

  if (signals.includes('new_clients')) {
    pushAction({
      type: 'lead_gen_focus',
      title: 'Reforçar a origem de leads que alimentou os meses bons',
      rationale:
        'O padrão inclui entrada de clientes novos; priorizar a mesma origem evita depender só da base.',
      payload: { source: 'origem_dos_meses_top' },
      hrefHint: '/formularios',
    });
  }

  return {
    headline: `O que ${topLabels} tiveram em comum`,
    winningPatternSummary: patternParts.join(' '),
    whatGoodMonthsHad: whatGood,
    whatWeakMonthsMissed: whatWeak,
    replicableMethod: [
      'Semana 1: escolher 2–3 procedimentos âncora do padrão (os que puxaram ticket ou volume).',
      'Semana 2: treinar a equipe a oferecer o complemento (upsell) nos atendimentos já marcados.',
      'Semana 3: reativar quem sumiu da base com a mesma lógica do mês bom.',
      'Semana 4: fechar a fila da jornada e revisar se o mês está repetindo o mecanismo — não só o faturamento.',
    ],
    risksAndTraps: [
      'Não tentar “repetir o mês bom” só olhando o total — o que importa é o mecanismo (ticket, volume, upsell, base).',
      'Não forçar procedimento caro sem combinação ou contexto que já funcionou na clínica.',
    ],
    proposedActions: actions.slice(0, 8),
  };
}

module.exports = {
  MONTH_LABELS,
  round2,
  pct,
  monthLabel,
  monthKey,
  parseMonthKey,
  rankMonths,
  inferPatternSignals,
  pickHighTicketAnchors,
  pickVolumeLeaders,
  isCourseProcedure,
  filterClientFacingProcedures,
  percentileSorted,
  classifyTicketBand,
  emptyTicketBands,
  avgOf,
  sumOf,
  buildContrastDiff,
  mergeProcedureMaps,
  buildFallbackPlaybook,
};
