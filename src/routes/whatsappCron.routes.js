const express = require('express');
const router = express.Router();
const { processRemindersCron } = require('../controllers/whatsapp.controller');
const {
  processPlatformDigests,
} = require('../services/platformClinicDigest.service');

function authenticateWhatsAppCron(req, res, next) {
  const expected = String(process.env.WHATSAPP_CRON_SECRET || '').trim();
  if (!expected) {
    return res.status(503).json({
      success: false,
      error: 'WHATSAPP_CRON_SECRET não configurada no servidor.',
      code: 'CRON_NOT_CONFIGURED',
    });
  }

  const header =
    req.headers['x-cron-secret'] ||
    req.headers['X-Cron-Secret'] ||
    '';
  const provided = String(header).trim();
  if (!provided || provided !== expected) {
    return res.status(401).json({
      success: false,
      error: 'Cron secret inválido.',
    });
  }

  return next();
}

router.post('/process-reminders', authenticateWhatsAppCron, processRemindersCron);

router.post('/process-platform-digests', authenticateWhatsAppCron, async (req, res) => {
  try {
    const data = await processPlatformDigests(new Date());
    return res.json({ success: true, data });
  } catch (error) {
    console.error('[cron] process-platform-digests:', error.message);
    return res.status(error.statusCode || 500).json({
      success: false,
      error: error.message || 'Falha ao processar digests da plataforma',
      code: error.code || 'PLATFORM_DIGESTS_FAILED',
    });
  }
});

module.exports = router;
