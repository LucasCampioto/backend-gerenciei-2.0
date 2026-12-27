const { scopeUserId } = require('../utils/tenantScope');
const { buildWinningMonthsFacts } = require('../services/winningMonthsFacts.service');
const {
  generateSalesPlaybook,
  getLatestSalesPlaybook,
  approvePlaybookAction,
  rejectPlaybookAction,
  unapprovePlaybookAction,
} = require('../services/salesPlaybook.service');

async function getWinningMonthsFacts(req, res, next) {
  try {
    const year = req.query.year ? parseInt(req.query.year, 10) : undefined;
    const data = await buildWinningMonthsFacts(scopeUserId(req), { year });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

async function generateSalesPlaybookHandler(req, res, next) {
  try {
    const year = req.body?.year || req.query.year
      ? parseInt(req.body?.year || req.query.year, 10)
      : undefined;
    const data = await generateSalesPlaybook(scopeUserId(req), { year }, req);
    res.json({ success: true, data });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
}

async function getLatestSalesPlaybookHandler(req, res, next) {
  try {
    const year = req.query.year ? parseInt(req.query.year, 10) : undefined;
    const data = await getLatestSalesPlaybook(scopeUserId(req), { year });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

async function approveSalesPlaybookAction(req, res, next) {
  try {
    const data = await approvePlaybookAction(
      scopeUserId(req),
      req.params.localId,
      {},
      req
    );
    res.json({ success: true, data });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
}

async function approveAllSalesPlaybookActions(req, res, next) {
  try {
    const data = await approvePlaybookAction(
      scopeUserId(req),
      null,
      { approveAll: true },
      req
    );
    res.json({ success: true, data });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
}

async function rejectSalesPlaybookAction(req, res, next) {
  try {
    const data = await rejectPlaybookAction(scopeUserId(req), req.params.localId);
    res.json({ success: true, data });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
}

async function unapproveSalesPlaybookAction(req, res, next) {
  try {
    const data = await unapprovePlaybookAction(scopeUserId(req), req.params.localId);
    res.json({ success: true, data });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
}

module.exports = {
  getWinningMonthsFacts,
  generateSalesPlaybookHandler,
  getLatestSalesPlaybookHandler,
  approveSalesPlaybookAction,
  approveAllSalesPlaybookActions,
  rejectSalesPlaybookAction,
  unapproveSalesPlaybookAction,
};
