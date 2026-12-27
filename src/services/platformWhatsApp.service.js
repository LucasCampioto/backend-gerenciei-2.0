const PlatformWhatsAppSettings = require('../models/PlatformWhatsAppSettings');
const PlatformWhatsAppLog = require('../models/PlatformWhatsAppLog');
const User = require('../models/User');
const wame = require('./wame.client');
const tyxterService = require('./tyxter.service');
const { stripPhoneDigits, isValidBrazilianPhone } = require('../utils/phoneMatch');

const TEST_RATE_LIMIT_MS = 30_000;
const SEGMENT_MAX = 100;
const SEGMENT_DELAY_MS = 400;

function getPlatformInstanceKey() {
  return String(process.env.WAME_PLATFORM_INSTANCE_KEY || '').trim();
}

function isPlatformTyxterPreferred() {
  return tyxterService.isPlatformTyxterPreferred();
}

function assertPlatformConfigured() {
  if (isPlatformTyxterPreferred()) {
    const phoneNumberId = tyxterService.getPlatformPhoneNumberId();
    if (!phoneNumberId) {
      const err = new Error(
        'WhatsApp da plataforma não configurado (TYXTER_PLATFORM_PHONE_NUMBER_ID).',
      );
      err.statusCode = 503;
      err.code = 'PLATFORM_TYXTER_NOT_CONFIGURED';
      throw err;
    }
    return phoneNumberId;
  }
  const key = getPlatformInstanceKey();
  if (!key) {
    const err = new Error(
      'WhatsApp da plataforma não configurado (WAME_PLATFORM_INSTANCE_KEY).',
    );
    err.statusCode = 503;
    err.code = 'PLATFORM_WAME_NOT_CONFIGURED';
    throw err;
  }
  return key;
}

async function getOrCreateSettings() {
  let doc = await PlatformWhatsAppSettings.findOne({ key: 'default' });
  if (!doc) {
    doc = await PlatformWhatsAppSettings.create({ key: 'default' });
  }
  return doc;
}

function serialize(settings, extra = {}) {
  const tyxterPreferred = isPlatformTyxterPreferred();
  return {
    status: settings.status,
    connectedPhone: settings.connectedPhone || '',
    configured: tyxterPreferred || Boolean(getPlatformInstanceKey()),
    channel: tyxterPreferred ? 'tyxter' : 'wame',
    updatedAt: settings.updatedAt || null,
    ...extra,
  };
}

async function syncStatusFromWame(settings) {
  const instanceKey = assertPlatformConfigured();
  try {
    const info = await wame.getInstance(instanceKey);
    settings.status = info.status;
    if (info.phone) settings.connectedPhone = info.phone;
    if (info.status === 'qr' && info.qr) settings.lastQr = info.qr;
    if (info.status === 'connected') settings.lastQr = '';
    await settings.save();
    return { settings, qr: info.qr, error: null };
  } catch (error) {
    console.warn('[platform-whatsapp] sync:', error.message);
    return { settings, qr: null, error: error.message };
  }
}

async function connect() {
  const instanceKey = assertPlatformConfigured();
  const settings = await getOrCreateSettings();
  const info = await wame.connectInstance(instanceKey);
  if (info.status === 'connected') {
    settings.status = 'connected';
    if (info.phone) settings.connectedPhone = info.phone;
    settings.lastQr = '';
  } else {
    settings.status = 'qr';
    if (info.qr) settings.lastQr = info.qr;
  }
  await settings.save();
  return {
    ...serialize(settings),
    qr: settings.status === 'qr' ? info.qr || settings.lastQr || null : null,
  };
}

async function getStatus() {
  const settings = await getOrCreateSettings();
  if (isPlatformTyxterPreferred()) {
    try {
      const ready = await tyxterService.assertPlatformTyxterReady();
      settings.status = 'connected';
      if (ready.connectedPhone) settings.connectedPhone = ready.connectedPhone;
      await settings.save();
      return {
        ...serialize(settings),
        qr: null,
        providerError: null,
        tyxterPhoneNumberId: ready.phoneNumberId,
      };
    } catch (error) {
      return {
        ...serialize(settings),
        qr: null,
        providerError: error.message || 'Tyxter plataforma indisponível',
        configured: true,
      };
    }
  }
  if (!getPlatformInstanceKey()) {
    return {
      ...serialize(settings),
      qr: null,
      providerError: 'WAME_PLATFORM_INSTANCE_KEY não configurada',
      configured: false,
    };
  }
  const { settings: synced, qr, error } = await syncStatusFromWame(settings);
  return {
    ...serialize(synced),
    qr: synced.status === 'qr' ? qr || synced.lastQr || null : null,
    providerError: error || null,
  };
}

async function disconnect() {
  const settings = await getOrCreateSettings();
  const key = getPlatformInstanceKey();
  try {
    if (key) await wame.disconnectInstance(key);
  } catch (error) {
    console.warn('[platform-whatsapp] disconnect:', error.message);
  }
  settings.status = 'disconnected';
  settings.connectedPhone = '';
  settings.lastQr = '';
  await settings.save();
  return serialize(settings);
}

async function ensureConnected(settings) {
  const { settings: synced } = await syncStatusFromWame(settings);
  if (synced.status !== 'connected') {
    const err = new Error(
      'WhatsApp da plataforma desconectado. Conecte via QR Code antes de enviar.',
    );
    err.statusCode = 409;
    err.code = 'PLATFORM_WHATSAPP_NOT_CONNECTED';
    throw err;
  }
  return synced;
}

function validatePhone(phone) {
  const digits = stripPhoneDigits(phone);
  if (!isValidBrazilianPhone(phone) && digits.length < 10) {
    const err = new Error('Informe um telefone válido com DDD.');
    err.statusCode = 400;
    throw err;
  }
  return phone;
}

async function sendTest({ phone, text, sentByUserId } = {}) {
  const instanceKey = assertPlatformConfigured();
  const settings = await ensureConnected(await getOrCreateSettings());

  if (settings.lastTestSentAt) {
    const elapsed = Date.now() - new Date(settings.lastTestSentAt).getTime();
    if (elapsed < TEST_RATE_LIMIT_MS) {
      const waitSec = Math.ceil((TEST_RATE_LIMIT_MS - elapsed) / 1000);
      const err = new Error(`Aguarde ${waitSec}s antes de enviar outro teste.`);
      err.statusCode = 429;
      err.code = 'TEST_RATE_LIMIT';
      throw err;
    }
  }

  const target = validatePhone(phone);
  const body =
    String(text || '').trim() ||
    'Teste Gerenciei Admin — WhatsApp da plataforma conectado ✅';

  await wame.sendText(target, body, instanceKey);
  settings.lastTestSentAt = new Date();
  await settings.save();

  await PlatformWhatsAppLog.create({
    kind: 'test',
    toPhone: wame.toInternationalPhone(target),
    text: body,
    status: 'sent',
    sentByUserId: sentByUserId || null,
  });

  return { ok: true, to: wame.toInternationalPhone(target) };
}

async function notifyClinic({ userId, text, sentByUserId } = {}) {
  const instanceKey = assertPlatformConfigured();
  await ensureConnected(await getOrCreateSettings());

  const body = String(text || '').trim();
  if (!body) {
    const err = new Error('Mensagem é obrigatória');
    err.statusCode = 400;
    throw err;
  }

  const user = await User.findById(userId).select('name email clinic phone').lean();
  if (!user) {
    const err = new Error('Clínica não encontrada');
    err.statusCode = 404;
    throw err;
  }
  if (!user.phone) {
    const err = new Error('Esta clínica não tem telefone cadastrado');
    err.statusCode = 400;
    err.code = 'CLINIC_NO_PHONE';
    throw err;
  }

  const target = validatePhone(user.phone);
  try {
    await wame.sendText(target, body, instanceKey);
    await PlatformWhatsAppLog.create({
      kind: 'notify_clinic',
      toPhone: wame.toInternationalPhone(target),
      userId: user._id,
      text: body,
      status: 'sent',
      sentByUserId: sentByUserId || null,
    });
    return {
      ok: true,
      userId: String(user._id),
      clinic: user.clinic || user.name,
      to: wame.toInternationalPhone(target),
    };
  } catch (error) {
    await PlatformWhatsAppLog.create({
      kind: 'notify_clinic',
      toPhone: wame.toInternationalPhone(target),
      userId: user._id,
      text: body,
      status: 'failed',
      error: error.message || 'send_failed',
      sentByUserId: sentByUserId || null,
    });
    throw error;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function notifySegment({ filter = {}, text, sentByUserId, dryRun = false } = {}) {
  const body = String(text || '').trim();
  if (!body) {
    const err = new Error('Mensagem é obrigatória');
    err.statusCode = 400;
    throw err;
  }

  const query = {
    phone: { $exists: true, $nin: [null, ''] },
  };
  if (filter.subscriptionStatus) {
    query.subscriptionStatus = String(filter.subscriptionStatus);
  }
  if (filter.accountType === 'official' || filter.accountType === 'partner_test') {
    query.accountType = filter.accountType;
  } else {
    query.accountType = 'official';
  }
  if (filter.planTier) {
    query.planTier = String(filter.planTier);
  }

  const candidates = await User.find(query)
    .select('name email clinic phone subscriptionStatus planTier')
    .limit(SEGMENT_MAX)
    .lean();

  const preview = candidates.map((u) => ({
    userId: String(u._id),
    clinic: u.clinic || u.name,
    email: u.email,
    phone: u.phone,
    subscriptionStatus: u.subscriptionStatus || '',
  }));

  if (dryRun) {
    return {
      dryRun: true,
      count: preview.length,
      recipients: preview,
    };
  }

  const instanceKey = assertPlatformConfigured();
  await ensureConnected(await getOrCreateSettings());

  const results = { sent: 0, failed: 0, skipped: 0, errors: [] };

  for (const user of candidates) {
    try {
      validatePhone(user.phone);
      await wame.sendText(user.phone, body, instanceKey);
      await PlatformWhatsAppLog.create({
        kind: 'notify_segment',
        toPhone: wame.toInternationalPhone(user.phone),
        userId: user._id,
        text: body,
        status: 'sent',
        filter,
        sentByUserId: sentByUserId || null,
      });
      results.sent += 1;
    } catch (error) {
      results.failed += 1;
      results.errors.push({
        userId: String(user._id),
        error: error.message || 'failed',
      });
      await PlatformWhatsAppLog.create({
        kind: 'notify_segment',
        toPhone: stripPhoneDigits(user.phone),
        userId: user._id,
        text: body,
        status: 'failed',
        error: error.message || 'failed',
        filter,
        sentByUserId: sentByUserId || null,
      });
    }
    await sleep(SEGMENT_DELAY_MS);
  }

  return {
    dryRun: false,
    count: candidates.length,
    ...results,
  };
}

async function listRecentLogs({ limit = 30 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const items = await PlatformWhatsAppLog.find({})
    .sort({ createdAt: -1 })
    .limit(lim)
    .lean();
  return {
    items: items.map((doc) => ({
      id: String(doc._id),
      kind: doc.kind,
      toPhone: doc.toPhone,
      userId: doc.userId ? String(doc.userId) : null,
      text: doc.text,
      status: doc.status,
      error: doc.error || '',
      createdAt: doc.createdAt,
    })),
  };
}

module.exports = {
  connect,
  getStatus,
  disconnect,
  sendTest,
  notifyClinic,
  notifySegment,
  listRecentLogs,
  getPlatformInstanceKey,
  isPlatformTyxterPreferred,
};
