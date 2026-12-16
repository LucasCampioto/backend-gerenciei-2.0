const { formatBRL } = require('./score');
const { stepsForSignal, actionTitleForSignal } = require('../../constants/checkupPlaybook');

function signed(n) {
  if (n == null) return null;
  return `${n > 0 ? '+' : ''}${String(n).replace('.', ',')}%`;
}

/**
 * Análise escrita só com regras — usada quando o agente de IA está fora do ar
 * e enviada ao agente como fallback. Mesmo formato da resposta da IA.
 *
 * @param {object} facts  resultado de buildCheckupFacts
 * @returns {{ summary: string, highlights: string[], alerts: string[],
 *   recommendations: { title: string, why: string, impactBRL: number|null, ctaPath: string|null, steps: string[] }[],
 *   nextPeriodFocus: string[] }}
 */
function buildRuleAnalysis(facts) {
  const { period, dre, comparisons, score, signals, costs } = facts;

  if (!dre?.receita) {
    return {
      summary: `Ainda não há vendas registradas em ${period.label}. Registre as vendas para o Check-up analisar o período.`,
      highlights: [],
      alerts: [],
      recommendations: [],
      nextPeriodFocus: [],
    };
  }

  const partes = [
    `Em ${period.label}${period.partial ? ' (até hoje)' : ''}, a clínica faturou ${formatBRL(dre.receita)}`,
  ];
  const recVar = comparisons?.anterior?.receitaPct;
  if (recVar != null) partes.push(` (${signed(recVar)} vs período anterior)`);
  partes.push(
    dre.lucro >= 0
      ? ` e sobraram ${formatBRL(dre.lucro)} de lucro, margem de ${String(dre.margemLiquidaPct).replace('.', ',')}%.`
      : ` e fechou com prejuízo de ${formatBRL(-dre.lucro)}.`
  );
  const meta = facts.meta;
  if (meta?.meta > 0) {
    const pctTxt = `${String(meta.pct ?? 0).replace('.', ',')}%`;
    const frase = {
      batida: ` Meta de faturamento de ${formatBRL(meta.meta)} batida (${pctTxt}).`,
      nao_batida: ` A meta de ${formatBRL(meta.meta)} não foi batida: chegou a ${pctTxt}, faltaram ${formatBRL(meta.falta)}.`,
      adiantada: ` Meta de ${formatBRL(meta.meta)}: ${pctTxt} atingidos, acima do ritmo esperado.`,
      no_ritmo: ` Meta de ${formatBRL(meta.meta)}: ${pctTxt} atingidos, no ritmo esperado.`,
      atrasada: ` Meta de ${formatBRL(meta.meta)}: ${pctTxt} atingidos, abaixo do ritmo — faltam ${formatBRL(meta.falta)}.`,
    }[meta.status];
    if (frase) partes.push(frase);
  }
  if (score?.score != null) {
    const status = { saudavel: 'saudável', atencao: 'pede atenção', critico: 'está crítica' }[score.status];
    partes.push(` Nota de saúde ${score.score}/100: a operação ${status}.`);
  }

  const maiorCategoria = costs?.categorias?.[0];
  const highlights = (signals?.positivos || []).map((p) => p.title);
  if (maiorCategoria) {
    highlights.push(`Maior gasto: ${maiorCategoria.categoria} (${formatBRL(maiorCategoria.total)}, ${String(maiorCategoria.pctReceita ?? 0).replace('.', ',')}% da receita).`);
  }

  const recommendations = (signals?.alertas || []).slice(0, 4).map((a) => ({
    title: actionTitleForSignal(a),
    why: `${a.title}. ${a.detail}`,
    impactBRL: a.impactBRL ?? null,
    ctaPath: a.ctaPath || null,
    steps: stepsForSignal(a),
  }));

  return {
    summary: partes.join(''),
    highlights: highlights.slice(0, 5),
    alerts: (signals?.alertas || []).map((a) => `${a.title}. ${a.detail}`),
    recommendations,
    nextPeriodFocus: recommendations.slice(0, 3).map((r) => r.title),
  };
}

module.exports = { buildRuleAnalysis };
