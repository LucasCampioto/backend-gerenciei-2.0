const tyxter = require('../services/tyxter.client');
const tyxterService = require('../services/tyxter.service');
const tyxterInbound = require('../services/tyxterInbound.service');
const TyxterInboundMessage = require('../models/TyxterInboundMessage');
const { scopeUserId } = require('../utils/tenantScope');

function httpError(res, error, fallbackStatus = 500) {
  const status = error.statusCode || fallbackStatus;
  return res.status(status).json({
    success: false,
    error: error.message || 'Erro interno',
    code: error.code || undefined,
    details: error.details || undefined,
  });
}

async function account(req, res) {
  try {
    const data = await tyxterService.authenticateAccount();
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function listPhones(req, res) {
  try {
    const data = await tyxterService.listActivePhoneNumbers();
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function bindPhone(req, res) {
  try {
    const data = await tyxterService.bindPhoneNumber(scopeUserId(req), {
      phoneNumberId: req.body?.phoneNumberId || req.body?.tyxterPhoneNumberId,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function connectByon(req, res) {
  try {
    const data = await tyxterService.connectByon(scopeUserId(req), {
      phone: req.body?.phone,
      metaPhoneNumberId: req.body?.metaPhoneNumberId || req.body?.meta_phone_number_id,
      displayName: req.body?.displayName || req.body?.display_name,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function ensureWebhook(req, res) {
  try {
    const data = await tyxterService.ensureWebhookEndpoint(scopeUserId(req));
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function setProvider(req, res) {
  try {
    const data = await tyxterService.setProvider(scopeUserId(req), req.body?.provider);
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function syncStatus(req, res) {
  try {
    const data = await tyxterService.syncPhoneStatus(scopeUserId(req));
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function sendText(req, res) {
  try {
    const data = await tyxterService.sendClinicText(scopeUserId(req), {
      to: req.body?.to || req.body?.phone,
      body: req.body?.body || req.body?.message,
      metadata: req.body?.metadata,
      idempotencyKey: req.body?.idempotencyKey,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function sendTemplate(req, res) {
  try {
    const data = await tyxterService.sendClinicTemplate(scopeUserId(req), {
      to: req.body?.to || req.body?.phone,
      name: req.body?.name || req.body?.templateName,
      language: req.body?.language || 'pt_BR',
      variables: req.body?.variables,
      components: req.body?.components,
      metadata: req.body?.metadata,
      idempotencyKey: req.body?.idempotencyKey,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function listTemplates(req, res) {
  try {
    const data = await tyxter.listTemplates({
      limit: Number(req.query?.limit) || 50,
      starting_after: req.query?.starting_after,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function createTemplate(req, res) {
  try {
    const submit = Boolean(req.body?.submit);
    if (submit) {
      const data = await tyxterService.createAndSubmitTemplate({
        name: req.body?.name,
        language: req.body?.language || 'pt_BR',
        category: req.body?.category || 'utility',
        parameter_format: req.body?.parameter_format || req.body?.parameterFormat || 'POSITIONAL',
        components: req.body?.components,
      });
      return res.status(201).json({ success: true, data });
    }
    const data = await tyxter.createTemplate(
      {
        name: req.body?.name,
        language: req.body?.language || 'pt_BR',
        category: req.body?.category || 'utility',
        parameter_format: req.body?.parameter_format || req.body?.parameterFormat || 'POSITIONAL',
        components: req.body?.components,
      },
      { idempotencyKey: tyxterService.newIdempotencyKey('tpl') }
    );
    return res.status(201).json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

async function listInbound(req, res) {
  try {
    const userId = scopeUserId(req);
    const limit = Math.min(Number(req.query?.limit) || 40, 100);
    const rows = await TyxterInboundMessage.find({ userId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return res.json({ success: true, data: rows });
  } catch (error) {
    return httpError(res, error);
  }
}

async function listMessages(req, res) {
  try {
    const data = await tyxter.listMessages({
      limit: Number(req.query?.limit) || 20,
      direction: req.query?.direction,
      starting_after: req.query?.starting_after,
      include: req.query?.include,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return httpError(res, error);
  }
}

/** Webhook público — corpo raw já verificado no handler. */
async function webhook(req, res) {
  try {
    const data = await tyxterInbound.processWebhook(req);
    return res.status(200).json({ received: true, ...data });
  } catch (error) {
    const status = error.statusCode || 500;
    console.warn('[tyxter-webhook]', error.code || '', error.message);
    return res.status(status).json({
      received: false,
      error: error.message,
      code: error.code,
    });
  }
}

module.exports = {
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
  webhook,
};
