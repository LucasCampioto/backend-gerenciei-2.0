/**
 * Orquestra Tyxter no Gerenciei: conta, números Meta, webhook, templates e envio.
 */

const crypto = require('crypto');
const WhatsAppSettings = require('../models/WhatsAppSettings');
const tyxter = require('./tyxter.client');

const DEFAULT_SUBSCRIBED_EVENTS = [
  'message.received',
  'message.sent',
  'message.delivered',
  'message.read',
  'message.failed',
  'phone_number.verified',
  'phone_number.disconnected',
  'phone_number.released',
  'template.approved',
  'template.rejected',
];

function publicWebhookUrl() {
  const explicit = String(process.env.TYXTER_WEBHOOK_PUBLIC_URL || '').trim();
  if (explicit) return explicit.replace(/\/$/, '');
  const base = String(
    process.env.PUBLIC_API_BASE_URL || process.env.API_PUBLIC_URL || ''
  )
    .trim()
    .replace(/\/$/, '');
  if (!base) return '';
  return `${base}/api/webhooks/tyxter`;
}

function newIdempotencyKey(prefix = 'tyx') {
  return `${prefix}_${crypto.randomUUID()}`;
}

async function getOrCreateSettings(userId) {
  let settings = await WhatsAppSettings.findOne({ userId }).select(
    '+wameInstanceKey +tyxterWebhookSigningSecret'
  );
  if (!settings) {
    settings = await WhatsAppSettings.create({ userId });
    settings = await WhatsAppSettings.findById(settings._id).select(
      '+wameInstanceKey +tyxterWebhookSigningSecret'
    );
  }
  return settings;
}

function serializeTyxterSettings(settings) {
  const provider = settings.provider === 'tyxter' ? 'tyxter' : 'wame';
  return {
    provider,
    tyxterConfigured: tyxter.isConfigured(),
    tyxterPhoneNumberId: settings.tyxterPhoneNumberId || '',
    tyxterWebhookEndpointId: settings.tyxterWebhookEndpointId || '',
    hasWebhookSigningSecret: Boolean(settings.tyxterWebhookSigningSecret),
    webhookPublicUrl: publicWebhookUrl(),
    metaConnectUrl: 'https://tyxter.com/connect-whatsapp',
  };
}

async function authenticateAccount() {
  tyxter.assertConfigured();
  const account = await tyxter.getAccount();
  return {
    ok: true,
    account,
    baseUrl: tyxter.getBaseUrl(),
  };
}

async function listActivePhoneNumbers() {
  const page = await tyxter.listPhoneNumbers({ limit: 50, status: 'active' });
  const data = Array.isArray(page?.data) ? page.data : Array.isArray(page) ? page : [];
  return data;
}

/**
 * Associa um número Tyxter (já conectado à Meta) à clínica e troca o provider.
 */
async function bindPhoneNumber(userId, { phoneNumberId } = {}) {
  const id = String(phoneNumberId || '').trim();
  if (!id) {
    const err = new Error('Informe tyxterPhoneNumberId (id do número na Tyxter).');
    err.statusCode = 400;
    throw err;
  }

  const phone = await tyxter.getPhoneNumber(id);
  const status = String(phone?.status || phone?.data?.status || '').toLowerCase();
  const e164 =
    phone?.phone ||
    phone?.e164 ||
    phone?.display_phone_number ||
    phone?.data?.phone ||
    '';

  const settings = await getOrCreateSettings(userId);
  settings.provider = 'tyxter';
  settings.tyxterPhoneNumberId = id;
  if (status === 'active' || status === 'connected' || status === 'verified') {
    settings.status = 'connected';
  }
  if (e164) {
    settings.connectedPhone = String(e164).replace(/\D/g, '');
  }
  await settings.save();

  return {
    ...serializeTyxterSettings(settings),
    status: settings.status,
    connectedPhone: settings.connectedPhone,
    phone,
  };
}

/**
 * BYON: conecta número próprio com Meta phone_number_id via POST /v1/phone-numbers/connect
 */
async function connectByon(userId, { phone, metaPhoneNumberId, displayName } = {}) {
  const e164 = tyxter.toE164(phone);
  const metaId = String(metaPhoneNumberId || '').trim();
  if (!e164 || !metaId) {
    const err = new Error('Informe phone (E.164) e metaPhoneNumberId.');
    err.statusCode = 400;
    throw err;
  }

  const result = await tyxter.connectPhoneNumber(
    {
      phone: e164,
      meta_phone_number_id: metaId,
      ...(displayName ? { display_name: String(displayName).trim() } : {}),
    },
    { idempotencyKey: newIdempotencyKey('byon') }
  );

  const phoneNumberId =
    result?.id || result?.phone_number_id || result?.data?.id || '';

  if (phoneNumberId) {
    return bindPhoneNumber(userId, { phoneNumberId });
  }

  return { connected: result, ...serializeTyxterSettings(await getOrCreateSettings(userId)) };
}

/**
 * Registra (ou reusa) endpoint de webhook HTTPS na Tyxter e guarda signing_secret.
 */
async function ensureWebhookEndpoint(userId) {
  const url = publicWebhookUrl();
  if (!url || !url.startsWith('https://')) {
    const err = new Error(
      'Defina TYXTER_WEBHOOK_PUBLIC_URL ou PUBLIC_API_BASE_URL com HTTPS público para registrar o webhook.'
    );
    err.statusCode = 503;
    err.code = 'TYXTER_WEBHOOK_URL_MISSING';
    throw err;
  }

  const settings = await getOrCreateSettings(userId);

  if (settings.tyxterWebhookEndpointId && settings.tyxterWebhookSigningSecret) {
    return {
      reused: true,
      endpointId: settings.tyxterWebhookEndpointId,
      url,
      subscribed_events: DEFAULT_SUBSCRIBED_EVENTS,
    };
  }

  const created = await tyxter.createWebhookEndpoint(
    {
      url,
      description: `Gerenciei clinic ${userId}`,
      subscribed_events: DEFAULT_SUBSCRIBED_EVENTS,
    },
    { idempotencyKey: newIdempotencyKey(`wh_${userId}`) }
  );

  const endpointId = created?.id || created?.data?.id || '';
  const signingSecret =
    created?.signing_secret || created?.data?.signing_secret || '';

  if (!endpointId || !signingSecret) {
    const err = new Error('Tyxter não retornou id/signing_secret do webhook.');
    err.statusCode = 502;
    err.code = 'TYXTER_WEBHOOK_CREATE_FAILED';
    throw err;
  }

  // Segredo compartilhado por endpoint: se várias clínicas usam a mesma URL,
  // a primeira criação define o secret; demais clínicas reutilizam o mesmo endpoint id.
  settings.tyxterWebhookEndpointId = endpointId;
  settings.tyxterWebhookSigningSecret = signingSecret;
  await settings.save();

  // Propaga secret para outras clínicas que apontam para o mesmo endpoint (mesma URL).
  await WhatsAppSettings.updateMany(
    {
      tyxterWebhookEndpointId: endpointId,
      _id: { $ne: settings._id },
    },
    { $set: { tyxterWebhookSigningSecret: signingSecret } }
  );

  return {
    reused: false,
    endpointId,
    url,
    subscribed_events: DEFAULT_SUBSCRIBED_EVENTS,
  };
}

/**
 * Resolve secret de assinatura: settings da clínica ou qualquer clínica com o mesmo endpoint.
 */
async function resolveWebhookSigningSecret({ endpointId } = {}) {
  const envSecret = String(process.env.TYXTER_WEBHOOK_SIGNING_SECRET || '').trim();
  if (envSecret) return envSecret;

  if (endpointId) {
    const byEndpoint = await WhatsAppSettings.findOne({
      tyxterWebhookEndpointId: String(endpointId),
    })
      .select('+tyxterWebhookSigningSecret')
      .lean();
    if (byEndpoint?.tyxterWebhookSigningSecret) {
      return byEndpoint.tyxterWebhookSigningSecret;
    }
  }

  const any = await WhatsAppSettings.findOne({
    tyxterWebhookSigningSecret: { $exists: true, $ne: '' },
  })
    .select('+tyxterWebhookSigningSecret')
    .lean();
  return any?.tyxterWebhookSigningSecret || '';
}

async function findSettingsByPhoneNumberId(phoneNumberId) {
  const id = String(phoneNumberId || '').trim();
  if (!id) return null;
  return WhatsAppSettings.findOne({
    provider: 'tyxter',
    tyxterPhoneNumberId: id,
  })
    .select('+tyxterWebhookSigningSecret')
    .lean();
}

async function sendClinicText(userId, { to, body, metadata, idempotencyKey } = {}) {
  const settings = await getOrCreateSettings(userId);
  if (settings.provider !== 'tyxter') {
    const err = new Error('Clínica não está no provider Tyxter.');
    err.statusCode = 409;
    err.code = 'TYXTER_PROVIDER_REQUIRED';
    throw err;
  }
  const from = String(settings.tyxterPhoneNumberId || '').trim();
  if (!from) {
    const err = new Error('Número Tyxter não vinculado. Associe um phone_number_id ativo.');
    err.statusCode = 409;
    err.code = 'TYXTER_PHONE_MISSING';
    throw err;
  }
  if (settings.status !== 'connected') {
    const err = new Error('Número Tyxter não está conectado/ativo.');
    err.statusCode = 409;
    err.code = 'TYXTER_NOT_CONNECTED';
    throw err;
  }

  return tyxter.sendText({
    from,
    to,
    body,
    metadata: {
      gerenciei_user_id: String(userId),
      ...(metadata || {}),
    },
    idempotencyKey: idempotencyKey || newIdempotencyKey('msg'),
  });
}

async function sendClinicTemplate(
  userId,
  { to, name, language, variables, components, metadata, idempotencyKey } = {}
) {
  const settings = await getOrCreateSettings(userId);
  if (settings.provider !== 'tyxter') {
    const err = new Error('Clínica não está no provider Tyxter.');
    err.statusCode = 409;
    err.code = 'TYXTER_PROVIDER_REQUIRED';
    throw err;
  }
  const from = String(settings.tyxterPhoneNumberId || '').trim();
  if (!from) {
    const err = new Error('Número Tyxter não vinculado.');
    err.statusCode = 409;
    err.code = 'TYXTER_PHONE_MISSING';
    throw err;
  }

  return tyxter.sendTemplate({
    from,
    to,
    name,
    language: language || 'pt_BR',
    variables,
    components,
    metadata: {
      gerenciei_user_id: String(userId),
      ...(metadata || {}),
    },
    idempotencyKey: idempotencyKey || newIdempotencyKey('tpl'),
  });
}

/** Número Tyxter da plataforma (digests admin / Meta). */
function getPlatformPhoneNumberId() {
  return String(process.env.TYXTER_PLATFORM_PHONE_NUMBER_ID || '').trim();
}

/** Preferir Tyxter quando phone id + API key estão setados. */
function isPlatformTyxterPreferred() {
  return Boolean(getPlatformPhoneNumberId() && tyxter.isConfigured());
}

async function assertPlatformTyxterReady() {
  tyxter.assertConfigured();
  const phoneNumberId = getPlatformPhoneNumberId();
  if (!phoneNumberId) {
    const err = new Error(
      'TYXTER_PLATFORM_PHONE_NUMBER_ID não configurado (número prod da plataforma).'
    );
    err.statusCode = 503;
    err.code = 'TYXTER_PLATFORM_PHONE_MISSING';
    throw err;
  }

  const account = await tyxter.getAccount();
  const phone = await tyxter.getPhoneNumber(phoneNumberId);
  const status = String(phone?.status || '').toLowerCase();
  if (status && status !== 'active' && status !== 'verified') {
    const err = new Error(
      `Número Tyxter da plataforma não está ativo (status=${status || 'unknown'}).`
    );
    err.statusCode = 409;
    err.code = 'TYXTER_PLATFORM_PHONE_INACTIVE';
    throw err;
  }

  return {
    channel: 'tyxter',
    phoneNumberId,
    account,
    phone,
    connectedPhone: String(
      phone?.phone || phone?.e164 || phone?.display_phone_number || ''
    ).replace(/\D/g, ''),
  };
}

async function sendPlatformText({ to, body, metadata, idempotencyKey } = {}) {
  const { phoneNumberId } = await assertPlatformTyxterReady();
  return tyxter.sendText({
    from: phoneNumberId,
    to,
    body,
    metadata: {
      gerenciei_channel: 'platform',
      ...(metadata || {}),
    },
    idempotencyKey: idempotencyKey || newIdempotencyKey('plt_msg'),
  });
}

async function sendPlatformTemplate({
  to,
  name,
  language,
  variables,
  components,
  metadata,
  idempotencyKey,
} = {}) {
  const { phoneNumberId } = await assertPlatformTyxterReady();
  return tyxter.sendTemplate({
    from: phoneNumberId,
    to,
    name,
    language: language || 'pt_BR',
    variables,
    components,
    metadata: {
      gerenciei_channel: 'platform',
      ...(metadata || {}),
    },
    idempotencyKey: idempotencyKey || newIdempotencyKey('plt_tpl'),
  });
}

async function createAndSubmitTemplate(input) {
  const created = await tyxter.createTemplate(input, {
    idempotencyKey: newIdempotencyKey('tplcreate'),
  });
  const id = created?.id || created?.data?.id;
  if (!id) return { created, submitted: null };
  const submitted = await tyxter.submitTemplate(id, {
    idempotencyKey: newIdempotencyKey('tplsubmit'),
  });
  return { created, submitted };
}

async function setProvider(userId, provider) {
  const next = provider === 'tyxter' ? 'tyxter' : 'wame';
  const settings = await getOrCreateSettings(userId);
  settings.provider = next;
  if (next === 'tyxter' && settings.tyxterPhoneNumberId) {
    // status será sincronizado pelo bind / phone events
  } else if (next === 'wame') {
    // mantém status WAME atual
  }
  await settings.save();
  return serializeTyxterSettings(settings);
}

async function syncPhoneStatus(userId) {
  const settings = await getOrCreateSettings(userId);
  if (settings.provider !== 'tyxter' || !settings.tyxterPhoneNumberId) {
    return serializeTyxterSettings(settings);
  }
  try {
    const phone = await tyxter.getPhoneNumber(settings.tyxterPhoneNumberId);
    const status = String(phone?.status || '').toLowerCase();
    if (status === 'active' || status === 'verified') {
      settings.status = 'connected';
    } else if (status === 'disconnected' || status === 'released') {
      settings.status = 'disconnected';
    }
    const e164 = phone?.phone || phone?.e164 || phone?.display_phone_number || '';
    if (e164) settings.connectedPhone = String(e164).replace(/\D/g, '');
    await settings.save();
  } catch (error) {
    if (error.code === 'phone_number_not_found' || error.statusCode === 404) {
      settings.status = 'disconnected';
      await settings.save();
    } else {
      throw error;
    }
  }
  return {
    ...serializeTyxterSettings(settings),
    status: settings.status,
    connectedPhone: settings.connectedPhone,
  };
}

module.exports = {
  DEFAULT_SUBSCRIBED_EVENTS,
  publicWebhookUrl,
  newIdempotencyKey,
  serializeTyxterSettings,
  authenticateAccount,
  listActivePhoneNumbers,
  bindPhoneNumber,
  connectByon,
  ensureWebhookEndpoint,
  resolveWebhookSigningSecret,
  findSettingsByPhoneNumberId,
  sendClinicText,
  sendClinicTemplate,
  getPlatformPhoneNumberId,
  isPlatformTyxterPreferred,
  assertPlatformTyxterReady,
  sendPlatformText,
  sendPlatformTemplate,
  createAndSubmitTemplate,
  setProvider,
  syncPhoneStatus,
  getOrCreateSettings,
};
