const { scopeUserId, tenantCreateFields } = require('../utils/tenantScope');
const {
  buildRecoveryBoard,
  generateRecoveryMessage,
  markRecoverySent,
  recordRecoveryOutcome,
  buildRecoveryPipeline,
} = require('../services/recovery');
const { getRecoveredRevenue, parseDateRange } = require('../services/platformAttribution.service');

function startOfMonth(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function handle(fn) {
  return async (req, res, next) => {
    try {
      const data = await fn(req);
      res.json({ success: true, data });
    } catch (error) {
      if (error.statusCode && error.statusCode < 500) {
        return res.status(error.statusCode).json({ success: false, error: error.message });
      }
      next(error);
    }
  };
}

/** GET /api/commercial/recovery — quadro completo, sem IA. */
const getBoard = handle(async (req) => {
  const userId = scopeUserId(req);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const [board, recovered] = await Promise.all([
    buildRecoveryBoard(userId, { limit, offset, trigger: req.query.trigger || null }),
    getRecoveredRevenue(userId, { from: startOfMonth() }).catch(() => null),
  ]);
  return {
    ...board,
    totals: {
      ...board.totals,
      recoveredThisMonth: recovered?.total || 0,
      recoveredSalesThisMonth: recovered?.salesCount || 0,
    },
  };
});

/** POST /api/commercial/recovery/:clientId/message — gera uma mensagem. */
const generateMessage = handle((req) =>
  generateRecoveryMessage(scopeUserId(req), req.params.clientId, {
    trigger: req.body?.trigger,
    detail: String(req.body?.detail || '').slice(0, 300),
    procedureName: String(req.body?.procedureName || '').slice(0, 120),
    variant: Number(req.body?.variant) || 0,
  })
);

/** POST /api/commercial/recovery/:clientId/sent — registra o envio. */
const markSent = handle((req) =>
  markRecoverySent(scopeUserId(req), tenantCreateFields(req), req.params.clientId, {
    trigger: req.body?.trigger,
    message: String(req.body?.message || ''),
    detail: String(req.body?.detail || '').slice(0, 300),
    expectedValue: Math.max(Number(req.body?.expectedValue) || 0, 0),
    actionId: req.body?.actionId || null,
  })
);

/** GET /api/commercial/recovery/pipeline — quem já foi chamada, por etapa. */
const getPipeline = handle((req) => buildRecoveryPipeline(scopeUserId(req)));

/** POST /api/commercial/recovery/:clientId/outcome — agendou, não respondeu, não quer, adiar. */
const recordOutcome = handle((req) =>
  recordRecoveryOutcome(scopeUserId(req), req.params.clientId, {
    trigger: req.body?.trigger,
    outcome: req.body?.outcome,
    until: req.body?.until || null,
    reason: String(req.body?.reason || ''),
    actionId: req.body?.actionId || null,
    expectedValue: Math.max(Number(req.body?.expectedValue) || 0, 0),
  })
);

/** GET /api/commercial/recovery/recovered?from=&to= — vendas recuperadas por gatilho. */
const getRecovered = handle((req) => {
  // Mesmo tratamento de datas do relatório de impacto (fim do dia incluso).
  const range = parseDateRange(req.query.from, req.query.to);
  return getRecoveredRevenue(scopeUserId(req), {
    from: range.$gte || startOfMonth(),
    to: range.$lte || new Date(),
  });
});

module.exports = {
  getBoard,
  getPipeline,
  generateMessage,
  markSent,
  recordOutcome,
  getRecovered,
};
