const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth.middleware');
const { validate } = require('../middleware/validation.middleware');
const {
  listCommercialActions,
  patchCommercialAction,
  completeCommercialAction,
  snoozeCommercialAction,
  dismissCommercialAction,
  feedbackCommercialAction,
  getCommercialAction,
} = require('../controllers/commercialAction.controller');
const {
  qualify,
  offer,
  objection,
  conversation,
  approveJourney,
  advanceJourney,
  moveJourney,
  closingQueue,
  director,
  prepareLead,
  getContext,
  agnoStatus,
  learning,
  reactivationTargets,
  reactivationGenerate,
  reactivationContacted,
} = require('../controllers/intelligence.controller');
const {
  generateSalesPlaybookHandler,
  getLatestSalesPlaybookHandler,
  approveSalesPlaybookAction,
  approveAllSalesPlaybookActions,
  rejectSalesPlaybookAction,
  unapproveSalesPlaybookAction,
} = require('../controllers/salesPlaybook.controller');
const recovery = require('../controllers/recovery.controller');
const {
  patchCommercialActionSchema,
  completeCommercialActionSchema,
  snoozeCommercialActionSchema,
  feedbackCommercialActionSchema,
  objectionSchema,
  qualifySchema,
} = require('../validators/commercial.validator');

router.use(authenticate);

router.get('/actions', listCommercialActions);
router.get('/actions/:id', getCommercialAction);
router.patch('/actions/:id', validate(patchCommercialActionSchema), patchCommercialAction);
router.post('/actions/:id/complete', validate(completeCommercialActionSchema), completeCommercialAction);
router.post('/actions/:id/snooze', validate(snoozeCommercialActionSchema), snoozeCommercialAction);
router.post('/actions/:id/dismiss', dismissCommercialAction);
router.post('/actions/:id/feedback', validate(feedbackCommercialActionSchema), feedbackCommercialAction);

router.get('/closing-queue', closingQueue);
router.get('/agno-status', agnoStatus);
router.get('/learning', learning);
router.get('/clients/:clientId/context', getContext);
router.post('/clients/:clientId/qualify', validate(qualifySchema), qualify);
router.post('/clients/:clientId/offer', offer);
router.post('/clients/:clientId/objection', validate(objectionSchema), objection);
router.post('/clients/:clientId/conversation', conversation);
router.post('/clients/:clientId/journey/approve', approveJourney);
router.post('/clients/:clientId/journey/advance', advanceJourney);
router.post('/clients/:clientId/journey/move', moveJourney);
router.post('/clients/:clientId/prepare', prepareLead);
router.post('/director', director);
// Recuperar vendas: quadro sem IA; mensagem só quando a clínica clica.
router.get('/recovery', recovery.getBoard);
router.get('/recovery/recovered', recovery.getRecovered);
router.post('/recovery/:clientId/message', recovery.generateMessage);
router.post('/recovery/:clientId/sent', recovery.markSent);
router.post('/recovery/:clientId/outcome', recovery.recordOutcome);
router.get('/reactivation/targets', reactivationTargets);
router.post('/reactivation/generate', reactivationGenerate);
router.post('/reactivation/:clientId/contacted', reactivationContacted);

router.post('/sales-playbook/generate', generateSalesPlaybookHandler);
router.get('/sales-playbook/latest', getLatestSalesPlaybookHandler);
router.post('/sales-playbook/actions/approve-all', approveAllSalesPlaybookActions);
router.post('/sales-playbook/actions/:localId/approve', approveSalesPlaybookAction);
router.post('/sales-playbook/actions/:localId/reject', rejectSalesPlaybookAction);
router.post('/sales-playbook/actions/:localId/unapprove', unapproveSalesPlaybookAction);

module.exports = router;
