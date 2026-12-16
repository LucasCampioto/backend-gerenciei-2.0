const mongoose = require('mongoose');
const CheckupAnalysis = require('../models/CheckupAnalysis');
const { scopeUserId, tenantCreateFields } = require('../utils/tenantScope');
const { parsePeriodKey, formatPeriodKey, currentPeriodKey } = require('../utils/checkupPeriod');
const { buildCheckupFacts } = require('../services/checkup/facts.service');
const { generateCheckupAnalysis, DAILY_LIMIT } = require('../services/checkup/analysis.service');
const goalsService = require('../services/checkup/goals.service');
const { spMonthKey } = require('../utils/checkupPeriod');

function ownerObjectId(req) {
  return new mongoose.Types.ObjectId(String(scopeUserId(req)));
}

/** Chave normalizada ou null. Sem período: mês atual. */
function resolvePeriodKey(raw) {
  if (raw == null || raw === '') return currentPeriodKey('M');
  const parsed = parsePeriodKey(raw);
  return parsed ? formatPeriodKey(parsed) : null;
}

function invalidPeriod(res) {
  return res.status(400).json({
    success: false,
    error: 'Período inválido. Use M:AAAA-MM, Q:AAAA-Q1..Q4, S:AAAA-S1..S2 ou Y:AAAA.',
  });
}

/** Erros esperados (período futuro, limite diário) voltam com a mensagem. */
function handleKnownError(err, res, next) {
  if (err?.statusCode && err.statusCode < 500) {
    return res.status(err.statusCode).json({ success: false, error: err.message });
  }
  return next(err);
}

function analysisSummary(doc) {
  return {
    id: String(doc._id),
    periodKey: doc.periodKey,
    periodType: doc.periodType,
    periodLabel: doc.periodLabel,
    isPartial: doc.isPartial,
    source: doc.source,
    score: doc.facts?.score?.score ?? null,
    receita: doc.facts?.dre?.receita ?? null,
    lucro: doc.facts?.dre?.lucro ?? null,
    margemLiquidaPct: doc.facts?.dre?.margemLiquidaPct ?? null,
    createdAt: doc.createdAt,
  };
}

function analysisFull(doc) {
  return { ...analysisSummary(doc), ai: doc.ai, facts: doc.facts };
}

/** GET /api/checkup/facts?period= */
async function getFacts(req, res, next) {
  try {
    const periodKey = resolvePeriodKey(req.query.period);
    if (!periodKey) return invalidPeriod(res);

    const userId = ownerObjectId(req);
    const [facts, latest] = await Promise.all([
      buildCheckupFacts(userId, periodKey),
      CheckupAnalysis.findOne({ userId, periodKey }).sort({ createdAt: -1 }).lean(),
    ]);

    return res.json({
      success: true,
      data: { facts, latestAnalysis: latest ? analysisFull(latest) : null, dailyLimit: DAILY_LIMIT },
    });
  } catch (err) {
    return handleKnownError(err, res, next);
  }
}

/** POST /api/checkup/analyses { period } */
async function createAnalysis(req, res, next) {
  try {
    const periodKey = resolvePeriodKey(req.body?.period);
    if (!periodKey) return invalidPeriod(res);

    const doc = await generateCheckupAnalysis({ tenantFields: tenantCreateFields(req), periodKey });
    return res.status(201).json({ success: true, data: analysisFull(doc.toObject()) });
  } catch (err) {
    return handleKnownError(err, res, next);
  }
}

/** GET /api/checkup/analyses?period=&type=&limit= */
async function listAnalyses(req, res, next) {
  try {
    const filter = { userId: ownerObjectId(req) };
    if (req.query.period) {
      const periodKey = resolvePeriodKey(req.query.period);
      if (!periodKey) return invalidPeriod(res);
      filter.periodKey = periodKey;
    }
    if (req.query.type) {
      const type = String(req.query.type).toUpperCase();
      if (!['M', 'Q', 'S', 'Y'].includes(type)) return invalidPeriod(res);
      filter.periodType = type;
    }
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));

    const docs = await CheckupAnalysis.find(filter)
      .select('periodKey periodType periodLabel isPartial source createdAt facts.score.score facts.dre.receita facts.dre.lucro facts.dre.margemLiquidaPct')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return res.json({ success: true, data: docs.map(analysisSummary) });
  } catch (err) {
    return next(err);
  }
}

/** GET /api/checkup/analyses/:id */
async function getAnalysis(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, error: 'Análise não encontrada' });
    }
    const doc = await CheckupAnalysis.findOne({ _id: req.params.id, userId: ownerObjectId(req) }).lean();
    if (!doc) return res.status(404).json({ success: false, error: 'Análise não encontrada' });
    return res.json({ success: true, data: analysisFull(doc) });
  } catch (err) {
    return next(err);
  }
}

/** Ano do parâmetro (ou o atual em SP); null quando inválido. */
function resolveYear(raw) {
  if (raw == null || raw === '') return Number(spMonthKey(new Date()).slice(0, 4));
  const year = Number(raw);
  return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
}

function invalidYear(res) {
  return res.status(400).json({ success: false, error: 'Ano inválido.' });
}

/** GET /api/checkup/goals?year= */
async function getGoals(req, res, next) {
  try {
    const year = resolveYear(req.query.year);
    if (!year) return invalidYear(res);
    const data = await goalsService.getGoalOverview(ownerObjectId(req), year);
    return res.json({ success: true, data });
  } catch (err) {
    return handleKnownError(err, res, next);
  }
}

/** POST /api/checkup/goals/preview { year, annualTarget, monthlyOverrides } */
async function previewGoal(req, res, next) {
  try {
    const year = resolveYear(req.body?.year);
    if (!year) return invalidYear(res);
    const data = await goalsService.previewGoal(ownerObjectId(req), { ...req.body, year });
    return res.json({ success: true, data });
  } catch (err) {
    return handleKnownError(err, res, next);
  }
}

/** PUT /api/checkup/goals/:year { annualTarget, monthlyOverrides } */
async function saveGoal(req, res, next) {
  try {
    const year = resolveYear(req.params.year);
    if (!year) return invalidYear(res);
    const tenantFields = tenantCreateFields(req);
    tenantFields.userId = ownerObjectId(req);
    await goalsService.saveGoal({
      tenantFields,
      actorUserId: req.userId,
      year,
      annualTarget: req.body.annualTarget,
      distribution: req.body.distribution || 'igual',
      monthlyOverrides: req.body.monthlyOverrides || {},
    });
    const data = await goalsService.getGoalOverview(ownerObjectId(req), year);
    return res.json({ success: true, data });
  } catch (err) {
    return handleKnownError(err, res, next);
  }
}

/** DELETE /api/checkup/goals/:year */
async function deleteGoal(req, res, next) {
  try {
    const year = resolveYear(req.params.year);
    if (!year) return invalidYear(res);
    const deleted = await goalsService.deleteGoal(ownerObjectId(req), year);
    if (!deleted) return res.status(404).json({ success: false, error: 'Meta não encontrada' });
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getFacts,
  createAnalysis,
  listAnalyses,
  getAnalysis,
  getGoals,
  previewGoal,
  saveGoal,
  deleteGoal,
  resolvePeriodKey,
};
