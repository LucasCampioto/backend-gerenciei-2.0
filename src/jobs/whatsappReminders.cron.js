/**
 * Cron local de lembretes WhatsApp + digests da plataforma — só para teste/dev.
 * Ative com WHATSAPP_LOCAL_CRON=1. Em produção use cron externo nos endpoints.
 */
const whatsappService = require('../services/whatsapp.service');
const {
  processPlatformDigests,
} = require('../services/platformClinicDigest.service');

const DEFAULT_INTERVAL_MS = 60_000;

function isEnabled() {
  const flag = String(process.env.WHATSAPP_LOCAL_CRON || '').trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

function intervalMs() {
  const parsed = parseInt(process.env.WHATSAPP_LOCAL_CRON_INTERVAL_MS, 10);
  if (Number.isFinite(parsed) && parsed >= 15_000) return parsed;
  return DEFAULT_INTERVAL_MS;
}

function summarizeDigestRun(data) {
  if (!data || data.skipped) {
    return `digestsSkipped=${data?.reason || 'unknown'}`;
  }
  const ran = Array.isArray(data.ran) ? data.ran : [];
  if (ran.length === 0) {
    return `digestsRan=0 dateKey=${data.dateKey || ''}`;
  }
  const parts = ran.map((row) => {
    if (row.skipped) return `${row.id}:skipped(${row.reason || ''})`;
    const sent = row.sent ?? row.ok ?? 0;
    const failed = row.failed ?? 0;
    return `${row.id}:sent=${sent}/failed=${failed}`;
  });
  return `digestsRan=${ran.length} [${parts.join('; ')}]`;
}

async function tickReminders() {
  try {
    const data = await whatsappService.processReminders();
    const sent = (data.results || []).reduce((sum, row) => sum + (row.sent || 0), 0);
    const failed = (data.results || []).reduce((sum, row) => sum + (row.failed || 0), 0);
    const outbox = data.outbox || {};
    const sim = data.simulationSweep || {};
    const noshow = data.noShowFollowUp || {};
    const inactive = data.inactiveReturn || {};
    console.log(
      `[whatsapp-cron] users=${data.processedUsers || 0} remindersSent=${sent} remindersFailed=${failed} ` +
        `outboxSent=${outbox.sent || 0} outboxFailed=${outbox.failed || 0} outboxSkipped=${outbox.skipped || 0} ` +
        `simQueued=${sim.queued || 0} noShowQueued=${noshow.queued || 0} inactiveQueued=${inactive.queued || 0}`
    );
  } catch (error) {
    console.warn('[whatsapp-cron] falha reminders:', error.message);
  }
}

async function tickPlatformDigests() {
  try {
    const data = await processPlatformDigests(new Date());
    console.log(`[whatsapp-cron] ${summarizeDigestRun(data)}`);
  } catch (error) {
    console.warn('[whatsapp-cron] falha digests:', error.message);
  }
}

async function tick() {
  await tickReminders();
  await tickPlatformDigests();
}

function startWhatsAppRemindersCron() {
  if (!isEnabled()) {
    return null;
  }

  const ms = intervalMs();
  console.log(
    `[whatsapp-cron] ativo — reminders + platform digests a cada ${Math.round(ms / 1000)}s`
  );

  // Primeira passagem após 5s (dá tempo do Mongo estabilizar).
  const boot = setTimeout(() => {
    tick();
  }, 5_000);

  const timer = setInterval(tick, ms);
  if (typeof timer.unref === 'function') timer.unref();
  if (typeof boot.unref === 'function') boot.unref();

  return timer;
}

module.exports = {
  startWhatsAppRemindersCron,
};
