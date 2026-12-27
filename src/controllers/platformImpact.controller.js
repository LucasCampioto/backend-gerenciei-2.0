const mongoose = require('mongoose');
const { scopeUserId } = require('../utils/tenantScope');
const { aggregatePlatformImpact } = require('../services/platformAttribution.service');

async function getPlatformImpact(req, res, next) {
  try {
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: 'startDate e endDate são obrigatórios',
      });
    }

    const data = await aggregatePlatformImpact(scopeUserId(req), startDate, endDate);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getPlatformImpact,
};
