const express = require('express');
const { authenticate } = require('../middleware/auth.middleware');
const { requireAnyPermission } = require('../middleware/orgAuth.middleware');
const {
  getFacts,
  createAnalysis,
  listAnalyses,
  getAnalysis,
  getGoals,
  previewGoal,
  saveGoal,
  deleteGoal,
} = require('../controllers/checkup.controller');
const { validate } = require('../middleware/validation.middleware');
const { goalSchema } = require('../validators/checkupGoal.validator');

const router = express.Router();

// Plano: gate global em planEntitlements.middleware (feature `checkup`).
router.use(authenticate);

router.get(
  '/facts',
  requireAnyPermission('checkup.diagnostico', 'checkup.resultado', 'checkup.custos'),
  getFacts
);
router.post('/analyses', requireAnyPermission('checkup.diagnostico'), createAnalysis);
router.get('/analyses', requireAnyPermission('checkup'), listAnalyses);
router.get('/analyses/:id', requireAnyPermission('checkup'), getAnalysis);

router.get('/goals', requireAnyPermission('checkup.metas'), getGoals);
router.post('/goals/preview', requireAnyPermission('checkup.metas'), validate(goalSchema), previewGoal);
router.put('/goals/:year', requireAnyPermission('checkup.metas'), validate(goalSchema), saveGoal);
router.delete('/goals/:year', requireAnyPermission('checkup.metas'), deleteGoal);

module.exports = router;
