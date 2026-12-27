/**
 * Cliente Tyxter (API oficial via SDK `tyxter`).
 * Auth: Bearer TYXTER_API_KEY. Base: TYXTER_API_BASE_URL (default https://api.tyxter.com).
 * A chave nunca deve ir para o front ou prompts.
 */

const DEFAULT_BASE_URL = 'https://api.tyxter.com';

let clientPromise = null;
let cachedKey = '';
let cachedBase = '';

function getBaseUrl() {
  return String(process.env.TYXTER_API_BASE_URL || DEFAULT_BASE_URL)
    .trim()
    .replace(/\/$/, '');
}

function getApiKey() {
  return String(process.env.TYXTER_API_KEY || '').trim();
}

function isConfigured() {
  return Boolean(getApiKey());
}

function assertConfigured() {
  const apiKey = getApiKey();
  if (!apiKey) {
    const err = new Error(
      'TYXTER_API_KEY não configurada. Defina a chave no ambiente do servidor.'
    );
    err.statusCode = 503;
    err.code = 'TYXTER_NOT_CONFIGURED';
    throw err;
  }
  return { apiKey, baseUrl: getBaseUrl() };
}

function mapTyxterError(error) {
  if (!error) {
    const err = new Error('Erro desconhecido da Tyxter');
    err.statusCode = 502;
    err.code = 'TYXTER_API_ERROR';
    return err;
  }

  if (error.code === 'TYXTER_NOT_CONFIGURED') return error;

  const status = Number(error.status || error.statusCode || 0) || 502;
  const code = String(error.code || error.error?.code || 'TYXTER_API_ERROR');
  const message =
    error.message ||
    error.error?.message ||
    `Tyxter HTTP ${status}`;

  const err = new Error(message);
  err.statusCode = status >= 400 && status < 600 ? status : 502;
  // Evita 401/403 vazarem como sessão expirada no front Gerenciei
  if (err.statusCode === 401 || err.statusCode === 403) {
    err.statusCode = 502;
  }
  err.code = code;
  err.details = error.error || error.details || undefined;
  err.retryable = Boolean(error.retryable ?? error.error?.retryable);
  return err;
}

async function loadSdk() {
  return import('tyxter');
}

async function getClient() {
  const { apiKey, baseUrl } = assertConfigured();
  if (!clientPromise || cachedKey !== apiKey || cachedBase !== baseUrl) {
    cachedKey = apiKey;
    cachedBase = baseUrl;
    clientPromise = loadSdk().then(({ Tyxter }) => new Tyxter({ apiKey, baseUrl }));
  }
  return clientPromise;
}

function toE164(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (String(phone).trim().startsWith('+')) {
    return `+${digits}`;
  }
  // BR: 10–11 nacionais → +55…
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`;
  if (digits.startsWith('55') && digits.length >= 12) return `+${digits}`;
  return `+${digits}`;
}

async function getAccount() {
  try {
    const client = await getClient();
    return await client.account.retrieve();
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function listPhoneNumbers(query = {}) {
  try {
    const client = await getClient();
    return await client.phoneNumbers.list(query);
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function getPhoneNumber(id) {
  try {
    const client = await getClient();
    return await client.phoneNumbers.retrieve(id);
  } catch (error) {
    throw mapTyxterError(error);
  }
}

/**
 * Conecta número próprio (BYON) já com Meta phone_number_id.
 * POST /v1/phone-numbers/connect
 */
async function connectPhoneNumber(input, { idempotencyKey } = {}) {
  try {
    const client = await getClient();
    return await client.phoneNumbers.connect(input, { idempotencyKey });
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function sendText({ from, to, body, metadata, idempotencyKey, traceId }) {
  try {
    const client = await getClient();
    return await client.whatsapp.sendText(
      {
        from,
        to: toE164(to),
        body: String(body || ''),
        ...(metadata ? { metadata } : {}),
      },
      {
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(traceId ? { traceId } : {}),
      }
    );
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function sendTemplate({
  from,
  to,
  name,
  language,
  variables,
  components,
  metadata,
  idempotencyKey,
  traceId,
}) {
  try {
    const client = await getClient();
    return await client.whatsapp.sendTemplate(
      {
        from,
        to: toE164(to),
        name,
        language,
        ...(variables ? { variables } : {}),
        ...(components ? { components } : {}),
        ...(metadata ? { metadata } : {}),
      },
      {
        ...(idempotencyKey ? { idempotencyKey } : {}),
        ...(traceId ? { traceId } : {}),
      }
    );
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function listMessages(query = {}) {
  try {
    const client = await getClient();
    return await client.messages.list(query);
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function getMessage(id) {
  try {
    const client = await getClient();
    return await client.messages.retrieve(id);
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function listTemplates(query = {}) {
  try {
    const client = await getClient();
    return await client.templates.list(query);
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function createTemplate(input, { idempotencyKey } = {}) {
  try {
    const client = await getClient();
    return await client.templates.create(input, { idempotencyKey });
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function submitTemplate(id, { idempotencyKey } = {}) {
  try {
    const client = await getClient();
    return await client.templates.submit(id, { idempotencyKey });
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function getTemplate(id) {
  try {
    const client = await getClient();
    return await client.templates.retrieve(id);
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function createWebhookEndpoint(input, { idempotencyKey } = {}) {
  try {
    const client = await getClient();
    return await client.webhookEndpoints.create(input, { idempotencyKey });
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function listWebhookEndpoints(query = {}) {
  try {
    const client = await getClient();
    return await client.webhookEndpoints.list(query);
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function testWebhookEndpoint(id, { idempotencyKey } = {}) {
  try {
    const client = await getClient();
    return await client.webhookEndpoints.test(id, { idempotencyKey });
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function verifyWebhookSignature(input) {
  const { verifyWebhookSignature: verify } = await import('tyxter/webhook-verifier');
  return verify(input);
}

/** Sandbox: readiness (só com chave tx_sandbox_). */
async function sandboxQuickstart() {
  try {
    const client = await getClient();
    return await client.sandbox.quickstart();
  } catch (error) {
    throw mapTyxterError(error);
  }
}

async function sandboxInboundCreate(input, { idempotencyKey } = {}) {
  try {
    const client = await getClient();
    return await client.sandbox.inboundMessages.create(input, { idempotencyKey });
  } catch (error) {
    throw mapTyxterError(error);
  }
}

module.exports = {
  DEFAULT_BASE_URL,
  getBaseUrl,
  getApiKey,
  isConfigured,
  assertConfigured,
  toE164,
  getAccount,
  listPhoneNumbers,
  getPhoneNumber,
  connectPhoneNumber,
  sendText,
  sendTemplate,
  listMessages,
  getMessage,
  listTemplates,
  createTemplate,
  submitTemplate,
  getTemplate,
  createWebhookEndpoint,
  listWebhookEndpoints,
  testWebhookEndpoint,
  verifyWebhookSignature,
  sandboxQuickstart,
  sandboxInboundCreate,
  mapTyxterError,
};
