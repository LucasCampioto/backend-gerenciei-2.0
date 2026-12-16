const CheckupAnalysis = require('../../models/CheckupAnalysis');
const { buildCheckupFacts } = require('./facts.service');
const { buildRuleAnalysis } = require('../../utils/checkup/ruleAnalysis');
const { spMonthStart, spDateKey } = require('../../utils/checkupPeriod');
const agno = require('../agno.client');
const { CHECKUP_PLAYBOOK } = require('../../constants/checkupPlaybook');

const DAILY_LIMIT = 10;

/** Telas que a IA pode sugerir como próximo passo. */
const ALLOWED_CTA_PATHS = new Set([
  '/checkup',
  '/checkup/resultado',
  '/checkup/custos',
  '/checkup/metas',
  '/gastos',
  '/lucro',
  '/taxas-pagamento',
  '/procedimentos',
  '/colaboradores',
  '/clientes',
  '/marketing/cupons',
  '/marketing/campanhas',
  '/marketing/reativacao',
  '/simulacoes/precificacao',
  '/funil',
  '/agenda',
]);

function str(value, max = 600) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function strList(value, maxItems = 8, maxLen = 300) {
  if (!Array.isArray(value)) return [];
  return value.map((v) => str(v, maxLen)).filter(Boolean).slice(0, maxItems);
}

/** Normaliza a resposta da IA; devolve null se não servir. */
function sanitizeAiAnalysis(data) {
  const summary = str(data?.summary, 2000);
  if (!summary) return null;
  const recommendations = (Array.isArray(data.recommendations) ? data.recommendations : [])
    .map((r) => {
      const title = str(r?.title, 200);
      if (!title) return null;
      const impact = Number(r?.impactBRL);
      const cta = str(r?.ctaPath, 100);
      return {
        title,
        why: str(r?.why, 600),
        impactBRL: Number.isFinite(impact) && impact > 0 ? Math.round(impact * 100) / 100 : null,
        ctaPath: ALLOWED_CTA_PATHS.has(cta) ? cta : null,
        steps: strList(r?.steps, 5, 300),
      };
    })
    .filter(Boolean)
    .slice(0, 6);
  return {
    summary,
    highlights: strList(data.highlights),
    alerts: strList(data.alerts),
    recommendations,
    nextPeriodFocus: strList(data.nextPeriodFocus, 5),
  };
}

/** Facts enxutos para o prompt (sem datas cruas nem detalhes de componentes). */
function factsForPrompt(facts) {
  return {
    periodo: { label: facts.period.label, tipo: facts.period.type, emAndamento: facts.period.partial, decorridoPct: facts.period.elapsedPct },
    dre: facts.dre,
    serieMensal: facts.monthly,
    pontoEquilibrioMensal: facts.breakEvenMensal,
    comparacoes: facts.comparisons,
    custos: facts.costs,
    clientes: facts.clientes,
    nota: { score: facts.score.score, status: facts.score.status },
    alertas: facts.signals.alertas,
    positivos: facts.signals.positivos,
    qualidadeDados: facts.dataQuality.map((d) => d.message),
    metaFaturamento: facts.meta || null,
    telasDisponiveis: [...ALLOWED_CTA_PATHS],
    repertorioDeTaticas: CHECKUP_PLAYBOOK,
  };
}

function startOfTodaySp(now) {
  const [y, m, d] = spDateKey(now).split('-').map(Number);
  return new Date(spMonthStart(y, m).getTime() + (d - 1) * 24 * 60 * 60 * 1000);
}

async function countGeneratedToday(userId, now) {
  return CheckupAnalysis.countDocuments({ userId, createdAt: { $gte: startOfTodaySp(now) } });
}

/**
 * Gera e salva a análise de um período.
 * @param {object} p
 * @param {object} p.tenantFields  tenantCreateFields(req)
 * @param {string} p.periodKey
 */
async function generateCheckupAnalysis({ tenantFields, periodKey, now = new Date() }) {
  const userId = tenantFields.userId;

  if ((await countGeneratedToday(userId, now)) >= DAILY_LIMIT) {
    const err = new Error(`Limite de ${DAILY_LIMIT} análises por dia atingido. Tente novamente amanhã.`);
    err.statusCode = 429;
    throw err;
  }

  const facts = await buildCheckupFacts(userId, periodKey, now);
  const ruleAnalysis = buildRuleAnalysis(facts);

  let ai = ruleAnalysis;
  let source = 'rule';
  let promptVersion = null;

  if (facts.dre.vendas > 0 && agno.isAgnoEnabled()) {
    try {
      const response = await agno.checkupAnalysis({
        userId: String(userId),
        facts: factsForPrompt(facts),
        context: { ruleAnalysis },
      });
      const parsed = response?.source === 'agno' ? sanitizeAiAnalysis(response?.data) : null;
      if (parsed) {
        ai = parsed;
        source = 'agent';
        promptVersion = response.promptVersion || agno.PROMPT_VERSION;
      }
    } catch (err) {
      console.error('[checkup] agente indisponível, usando análise por regras:', err?.message);
    }
  }

  return CheckupAnalysis.create({
    ...tenantFields,
    periodKey: facts.period.key,
    periodType: facts.period.type,
    periodLabel: facts.period.label,
    isPartial: facts.period.partial,
    facts,
    ai,
    source,
    promptVersion,
  });
}

module.exports = {
  DAILY_LIMIT,
  ALLOWED_CTA_PATHS,
  sanitizeAiAnalysis,
  factsForPrompt,
  startOfTodaySp,
  generateCheckupAnalysis,
};
