const { Router } = require('express');
const { authenticate } = require('../middleware/auth.middleware');
const { requirePlatformAdmin } = require('../middleware/platformAdmin.middleware');
const {
  getOverview,
  listTenants,
  getTenantDetail,
} = require('../services/simulation/platformAdminAnalytics');
const { getBillingSummary } = require('../services/simulation/platformBilling');
const {
  getUsageSummary,
  getUsageByUser,
  getUsageByUserDetail,
  getUsageDaily,
} = require('../services/simulation/aiUsageAnalytics');
const {
  createPartnerTestUser,
  updatePartnerTestUser,
  findUserByEmail,
  userToPublic,
} = require('../services/simulation/usersBilling');
const { sendPartnerTestWelcomeEmail } = require('../services/simulation/email');
const platformWhatsApp = require('../services/platformWhatsApp.service');

const router = Router();

router.use(authenticate);
router.use(requirePlatformAdmin);

router.get('/me', (req, res) => {
  const u = req.platformAdminUser;
  res.json({
    id: String(u._id),
    name: u.name,
    email: u.email,
    clinic: u.clinic || '',
  });
});

router.post('/partner-users', async (req, res) => {
  try {
    const {
      email,
      name,
      clinic,
      password,
      planTier,
      simulationCredits,
      previewCredits,
      partnerTestExpiresAt,
      partnerTestDurationDays,
    } = req.body || {};
    const em = String(email || '').toLowerCase().trim();
    const nm = String(name || '').trim();
    if (!em || !nm) {
      res.status(400).json({ message: 'email e name são obrigatórios' });
      return;
    }
    if (planTier == null || String(planTier).trim() === '') {
      res.status(400).json({ message: 'planTier é obrigatório (gestao ou profissional)' });
      return;
    }
    const existing = await findUserByEmail(em);
    if (existing) {
      res.status(409).json({ message: 'Já existe uma conta com este e-mail' });
      return;
    }
    const created = await createPartnerTestUser({
      name: nm,
      clinic,
      email: em,
      password: password != null && String(password).length > 0 ? password : undefined,
      planTier,
      planTierRequired: true,
      simulationCredits,
      previewCredits,
      partnerTestExpiresAt,
      partnerTestDurationDays,
    });
    if (created.error) {
      res.status(created.status || 400).json({ message: created.error });
      return;
    }
    const { user, plainPassword } = created;
    if (plainPassword) {
      await sendPartnerTestWelcomeEmail({
        to: em,
        tempPassword: plainPassword,
        loginUrl: (process.env.SUBSCRIPTION_WELCOME_LOGIN_URL || '').trim() || undefined,
      });
    }
    res.status(201).json({ user: userToPublic(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao criar conta parceiro' });
  }
});

router.patch('/partner-users/:id', async (req, res) => {
  try {
    const body = req.body || {};
    const updated = await updatePartnerTestUser(req.params.id, {
      name: body.name,
      clinic: body.clinic,
      phone: body.phone,
      planTier: body.planTier,
      simulationCredits: body.simulationCredits,
      previewCredits: body.previewCredits,
      partnerTestExpiresAt: body.partnerTestExpiresAt,
      partnerTestDurationDays: body.partnerTestDurationDays,
      clearPartnerTestExpiresAt: body.clearPartnerTestExpiresAt === true,
    });
    if (updated.error) {
      res.status(updated.status || 400).json({ message: updated.error });
      return;
    }
    res.json({ user: userToPublic(updated.user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao atualizar conta parceiro' });
  }
});

router.get('/overview', async (req, res) => {
  try {
    const overview = await getOverview({
      from: req.query.from || req.query.startDate,
      to: req.query.to || req.query.endDate,
    });
    res.json(overview);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao carregar overview' });
  }
});

router.get('/tenants', async (req, res) => {
  try {
    const data = await listTenants({
      q: req.query.q,
      page: req.query.page,
      limit: req.query.limit,
      accountType: req.query.accountType,
      subscriptionStatus: req.query.subscriptionStatus,
      planTier: req.query.planTier,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao listar tenants' });
  }
});

router.get('/tenants/:id', async (req, res) => {
  try {
    const detail = await getTenantDetail(req.params.id);
    if (detail.error) {
      res.status(detail.status).json({ message: detail.error });
      return;
    }
    res.json(detail);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao carregar tenant' });
  }
});

router.get('/billing/summary', async (req, res) => {
  try {
    const summary = await getBillingSummary();
    res.json(summary);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao carregar billing' });
  }
});

router.get('/usage/summary', async (req, res) => {
  try {
    const summary = await getUsageSummary({
      from: req.query.from,
      to: req.query.to,
    });
    res.json(summary);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao carregar resumo de uso de IA' });
  }
});

router.get('/usage/by-user/:userId', async (req, res) => {
  try {
    const detail = await getUsageByUserDetail(req.params.userId, {
      from: req.query.from,
      to: req.query.to,
      limit: req.query.limit,
    });
    if (detail.error) {
      res.status(detail.status).json({ message: detail.error });
      return;
    }
    res.json(detail);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao carregar uso por usuário' });
  }
});

router.get('/usage/by-user', async (req, res) => {
  try {
    const data = await getUsageByUser({
      from: req.query.from,
      to: req.query.to,
      limit: req.query.limit,
      sort: req.query.sort,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao carregar ranking de uso' });
  }
});

router.get('/usage/daily', async (req, res) => {
  try {
    const data = await getUsageDaily({
      from: req.query.from,
      to: req.query.to,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao carregar série diária' });
  }
});

router.post('/whatsapp/connect', async (req, res) => {
  try {
    const data = await platformWhatsApp.connect();
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro ao conectar WhatsApp',
      code: e.code,
    });
  }
});

router.get('/whatsapp/status', async (req, res) => {
  try {
    const data = await platformWhatsApp.getStatus();
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro ao consultar status',
      code: e.code,
    });
  }
});

router.post('/whatsapp/disconnect', async (req, res) => {
  try {
    const data = await platformWhatsApp.disconnect();
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro ao desconectar',
      code: e.code,
    });
  }
});

router.post('/whatsapp/test-send', async (req, res) => {
  try {
    const data = await platformWhatsApp.sendTest({
      phone: req.body?.phone,
      text: req.body?.text,
      sentByUserId: req.userId,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro ao enviar teste',
      code: e.code,
    });
  }
});

router.post('/whatsapp/notify-clinic', async (req, res) => {
  try {
    const data = await platformWhatsApp.notifyClinic({
      userId: req.body?.userId,
      text: req.body?.text,
      sentByUserId: req.userId,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro ao notificar clínica',
      code: e.code,
    });
  }
});

router.post('/whatsapp/notify-segment', async (req, res) => {
  try {
    const data = await platformWhatsApp.notifySegment({
      filter: req.body?.filter || {},
      text: req.body?.text,
      dryRun: Boolean(req.body?.dryRun),
      sentByUserId: req.userId,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro ao notificar segmento',
      code: e.code,
    });
  }
});

router.get('/whatsapp/logs', async (req, res) => {
  try {
    const data = await platformWhatsApp.listRecentLogs({ limit: req.query.limit });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao listar logs' });
  }
});

const clinicDigest = require('../services/platformClinicDigest.service');

router.get('/whatsapp/automations', async (req, res) => {
  try {
    const data = await clinicDigest.listAutomations();
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Erro ao listar automações' });
  }
});

router.get('/whatsapp/automations/:id', async (req, res) => {
  try {
    const data = await clinicDigest.getAutomationDetail(req.params.id);
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({ message: e.message || 'Erro ao carregar automação' });
  }
});

router.patch('/whatsapp/automations/:id', async (req, res) => {
  try {
    const data = await clinicDigest.updateAutomation(req.params.id, {
      enabled: req.body?.enabled,
      template: req.body?.template,
      scenario: req.body?.scenario,
      templates: req.body?.templates,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({ message: e.message || 'Erro ao salvar automação' });
  }
});

router.post('/whatsapp/automations/:id/preview', async (req, res) => {
  try {
    const data = await clinicDigest.previewAutomation(
      req.params.id,
      req.body?.userId || req.query.userId,
      { scenario: req.body?.scenario },
    );
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({ message: e.message || 'Erro no preview' });
  }
});

router.post('/whatsapp/automations/:id/generate-ai', async (req, res) => {
  try {
    const data = await clinicDigest.generateMessageWithAi({
      id: req.params.id,
      template: req.body?.template,
      sampleUserId: req.body?.userId,
      scenario: req.body?.scenario,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro ao gerar com IA',
      code: e.code,
    });
  }
});

router.post('/whatsapp/automations/:id/test-send', async (req, res) => {
  try {
    const data = await clinicDigest.testAutomationSend(req.params.id, {
      phone: req.body?.phone,
      userId: req.body?.userId,
      scenario: req.body?.scenario,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({
      message: e.message || 'Erro no teste',
      code: e.code,
    });
  }
});

router.get('/whatsapp/automations/:id/logs', async (req, res) => {
  try {
    const data = await clinicDigest.listAutomationLogs(req.params.id, {
      limit: req.query.limit,
    });
    res.json(data);
  } catch (e) {
    console.error(e);
    res.status(e.statusCode || 500).json({ message: e.message || 'Erro ao listar disparos' });
  }
});

module.exports = router;
