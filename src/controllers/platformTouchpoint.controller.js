const { scopeUserId, tenantCreateFields } = require('../utils/tenantScope');
const {
  recordUpsellClick,
  recordJourneyClick,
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

module.exports = {
  upsellClick,
  journeyClick,
};
