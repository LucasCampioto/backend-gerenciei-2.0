const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth.middleware');
const {
  account,
  listPhones,
  bindPhone,
  connectByon,
  ensureWebhook,
  setProvider,
  syncStatus,
  sendText,
  sendTemplate,
  listTemplates,
  createTemplate,
  listInbound,
  listMessages,
} = require('../controllers/tyxter.controller');

router.use(authenticate);

router.get('/account', account);
router.get('/phones', listPhones);
router.post('/phones/bind', bindPhone);
router.post('/phones/connect-byon', connectByon);
router.post('/webhook/ensure', ensureWebhook);
router.put('/provider', setProvider);
router.post('/sync-status', syncStatus);
router.post('/messages/text', sendText);
router.post('/messages/template', sendTemplate);
router.get('/messages', listMessages);
router.get('/templates', listTemplates);
router.post('/templates', createTemplate);
router.get('/inbound', listInbound);

module.exports = router;
