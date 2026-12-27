/**
 * Processa eventos assinados da Tyxter (message.received e status de entrega).
 */

const Client = require('../models/Client');
const TyxterInboundMessage = require('../models/TyxterInboundMessage');
const TyxterWebhookEvent = require('../models/TyxterWebhookEvent');
const WhatsAppSettings = require('../models/WhatsAppSettings');
const { findClientByPhone } = require('../utils/phoneMatch');
const { logActivity } = require('./clientActivity.service');
const tyxterService = require('./tyxter.service');
const tyxter = require('./tyxter.client');

function header(req, name) {
  const raw = req.headers[name] || req.headers[name.toLowerCase()];
  return Array.isArray(raw) ? raw[0] : String(raw || '');
}

function extractEnvelope(body) {
  if (!body || typeof body !== 'object') return { type: '', data: null, sourceEventId: '' };
  const type = String(body.type || body.event || '').trim();
  const data = body.data || body.payload?.data || body;
  const sourceEventId = String(body.source_event_id || body.id || '').trim();
  return { type, data, sourceEventId, occurredAt: body.occurred_at || null };
}

function extractInboundText(content) {
  if (!content || typeof content !== 'object') return { contentType: 'unknown', textBody: '' };
  const contentType = String(content.type || 'unknown');
  if (contentType === 'text') {
    return {
      contentType,
      textBody: String(content.text?.body || content.body || '').trim(),
    };
  }
  if (contentType === 'interactive') {
    const btn = content.interactive?.button_reply;
    const list = content.interactive?.list_reply;
    if (btn) {
      return {
        contentType,
        textBody: String(btn.title || btn.id || '').trim(),
      };
    }
    if (list) {
      return {
        contentType,
        textBody: String(list.title || list.id || '').trim(),
      };
    }
  }
  return { contentType, textBody: '' };
}

async function verifyAndParse(req) {
  const rawBody =
    Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : typeof req.rawBody === 'string'
        ? req.rawBody
        : typeof req.body === 'string'
          ? req.body
          : '';

  if (!rawBody) {
    const err = new Error('Corpo bruto ausente para verificação de assinatura Tyxter.');
    err.statusCode = 400;
    err.code = 'TYXTER_WEBHOOK_RAW_BODY_MISSING';
    throw err;
  }

  const signature = header(req, 'tyxter-webhook-signature');
  const timestamp = header(req, 'tyxter-webhook-timestamp');
  const envelopeId = header(req, 'tyxter-webhook-id');

  if (!signature || !timestamp || !envelopeId) {
    const err = new Error('Headers de webhook Tyxter ausentes.');
    err.statusCode = 401;
    err.code = 'TYXTER_WEBHOOK_HEADERS_MISSING';
    throw err;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    const err = new Error('JSON de webhook inválido.');
    err.statusCode = 400;
    throw err;
  }

  const secret = await tyxterService.resolveWebhookSigningSecret();
  if (!secret) {
    const err = new Error(
      'Signing secret Tyxter não configurado. Registre o webhook via ensureWebhookEndpoint.'
    );
    err.statusCode = 503;
    err.code = 'TYXTER_WEBHOOK_SECRET_MISSING';
    throw err;
  }

  const ok = await tyxter.verifyWebhookSignature({
    secret,
    timestamp,
    rawBody,
    signature,
  });
  if (!ok) {
    const err = new Error('Assinatura de webhook Tyxter inválida.');
    err.statusCode = 401;
    err.code = 'TYXTER_WEBHOOK_SIGNATURE_INVALID';
    throw err;
  }

  return { envelopeId, parsed, rawBody };
}

async function handleMessageReceived(data, { envelopeId, sourceEventId, occurredAt }) {
  const messageId = String(data?.message_id || data?.id || '').trim();
  const senderId = String(data?.sender?.id || '').trim();
  const recipientId = String(data?.recipient?.id || '').trim();
  const profileName = String(data?.sender?.profile_name || '').trim();
  const content = data?.content || {};
  const { contentType, textBody } = extractInboundText(content);

  const settings = await tyxterService.findSettingsByPhoneNumberId(recipientId);
  if (!settings) {
    console.warn('[tyxter-webhook] message.received sem clínica para phone', recipientId);
    return { ignored: true, reason: 'unknown_phone_number' };
  }

  const userId = settings.userId;
  let client = null;
  if (senderId) {
    client = await findClientByPhone(Client, userId, senderId);
  }

  if (messageId) {
    try {
      await TyxterInboundMessage.create({
        userId,
        clientId: client?._id || null,
        tyxterMessageId: messageId,
        phoneNumberId: recipientId,
        fromPhone: senderId,
        profileName,
        contentType,
        textBody,
        rawContent: content,
        occurredAt: occurredAt ? new Date(occurredAt) : new Date(),
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }

  if (client && textBody) {
    try {
      await logActivity({
        userId,
        clientId: client._id,
        clientName: client.name || '',
        type: 'whatsapp_inbound',
        content: textBody.slice(0, 2000),
      });
    } catch (error) {
      console.warn('[tyxter-webhook] logActivity falhou:', error.message);
    }
  }

  await TyxterWebhookEvent.updateOne(
    { envelopeId },
    {
      $set: {
        sourceEventId,
        type: 'message.received',
        phoneNumberId: recipientId,
        userId,
        messageId,
        payload: {
          fromPhone: senderId,
          contentType,
          textPreview: textBody.slice(0, 200),
        },
        processedAt: new Date(),
      },
    },
    { upsert: true }
  );

  return {
    ok: true,
    userId: String(userId),
    clientId: client ? String(client._id) : null,
    messageId,
    contentType,
  };
}

async function handlePhoneLifecycle(type, data) {
  const phoneNumberId = String(data?.phone_number_id || data?.id || '').trim();
  if (!phoneNumberId) return { ignored: true };

  const settings = await WhatsAppSettings.findOne({ tyxterPhoneNumberId: phoneNumberId });
  if (!settings) return { ignored: true, reason: 'unknown_phone' };

  if (type === 'phone_number.verified') {
    settings.status = 'connected';
    if (data?.phone) settings.connectedPhone = String(data.phone).replace(/\D/g, '');
  } else if (
    type === 'phone_number.disconnected' ||
    type === 'phone_number.released'
  ) {
    settings.status = 'disconnected';
  }
  await settings.save();
  return { ok: true, userId: String(settings.userId), status: settings.status };
}

async function processWebhook(req) {
  const { envelopeId, parsed } = await verifyAndParse(req);

  const existing = await TyxterWebhookEvent.findOne({ envelopeId }).select('_id').lean();
  if (existing) {
    return { duplicate: true, envelopeId };
  }

  // webhook.test — só confirma assinatura
  const { type, data, sourceEventId, occurredAt } = extractEnvelope(parsed);
  if (!type || type === 'webhook.test') {
    await TyxterWebhookEvent.create({
      envelopeId,
      sourceEventId,
      type: type || 'webhook.test',
      processedAt: new Date(),
    });
    return { ok: true, type: type || 'webhook.test' };
  }

  // Reserva o envelope antes do handler (evita race em retries)
  try {
    await TyxterWebhookEvent.create({
      envelopeId,
      sourceEventId,
      type,
      processedAt: new Date(),
    });
  } catch (error) {
    if (error?.code === 11000) return { duplicate: true, envelopeId };
    throw error;
  }

  if (type === 'message.received') {
    return handleMessageReceived(data, { envelopeId, sourceEventId, occurredAt });
  }

  if (
    type === 'phone_number.verified' ||
    type === 'phone_number.disconnected' ||
    type === 'phone_number.released'
  ) {
    return handlePhoneLifecycle(type, data);
  }

  // message.sent / delivered / read / failed — registra e segue
  await TyxterWebhookEvent.updateOne(
    { envelopeId },
    {
      $set: {
        messageId: String(data?.message_id || ''),
        phoneNumberId: String(data?.sender?.id || data?.recipient?.id || ''),
        payload: { statusType: type },
      },
    }
  );

  return { ok: true, type };
}

module.exports = {
  processWebhook,
  verifyAndParse,
  extractInboundText,
};
