const { scopeUserId, tenantCreateFields } = require('../utils/tenantScope');
const {
  recordUpsellClick,
  recordJourneyClick,
  recordReactivationTouchpoint,
} = require('../services/platformAttribution.service');

async function upsellClick(req, res, next) {
  try {
    const userId = scopeUserId(req);
    const doc = await recordUpsellClick(userId, tenantCreateFields(req), req.body || {});
    res.json({
      success: true,
      data: {
        touchpointId: String(doc._id),
        suggestionId: doc.suggestionId,
      },
    });
  } catch (error) {
    next(error);
  }
}

async function journeyClick(req, res, next) {
  try {
    const userId = scopeUserId(req);
    const doc = await recordJourneyClick(userId, tenantCreateFields(req), req.body || {});
    res.json({
      success: true,
      data: {
        touchpointId: String(doc._id),
      },
    });
  } catch (error) {
    next(error);
  }
}

async function reactivationClick(req, res, next) {
  try {
    const userId = scopeUserId(req);
    const action = req.body?.action === 'clicked' ? 'clicked' : 'contacted';
    const doc = await recordReactivationTouchpoint(
      userId,
      tenantCreateFields(req),
      req.body?.clientId,
      action,
      { clientName: req.body?.clientName || '' }
    );
    res.json({
      success: true,
      data: doc ? { touchpointId: String(doc._id) } : null,
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  upsellClick,
  journeyClick,
  reactivationClick,
};
