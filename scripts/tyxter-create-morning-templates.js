/**
 * One-shot: cria + submete os templates Meta do Resumo da manhã na Tyxter.
 *
 * Uso:
 *   node scripts/tyxter-create-morning-templates.js
 *
 * Requer TYXTER_API_KEY (tx_live_…). Após submit, aguarde status approved
 * no dashboard Tyxter antes do test-send / cron.
 */
require('dotenv').config();

const {
  buildMorningTemplateCreatePayloads,
} = require('../src/services/tyxterMorningDigest.templates');
const tyxterService = require('../src/services/tyxter.service');
const tyxter = require('../src/services/tyxter.client');

async function main() {
  tyxter.assertConfigured();

  const account = await tyxter.getAccount();
  console.log(
    `Conta Tyxter: ${account?.id || account?.name || 'ok'} (base ${tyxter.getBaseUrl()})`
  );

  const payloads = buildMorningTemplateCreatePayloads();
  const results = [];

  for (const payload of payloads) {
    console.log(`\n→ create+submit: ${payload.name}`);
    try {
      const { created, submitted } = await tyxterService.createAndSubmitTemplate(
        payload
      );
      const id = created?.id || created?.data?.id || submitted?.id;
      const status =
        submitted?.status ||
        created?.status ||
        submitted?.data?.status ||
        'unknown';
      console.log(`  id=${id || '?'} status=${status}`);
      results.push({ name: payload.name, id, status, ok: true });
    } catch (error) {
      console.error(
        `  ERRO ${payload.name}: ${error.code || ''} ${error.message}`
      );
      if (error.details) console.error('  details:', JSON.stringify(error.details));
      results.push({
        name: payload.name,
        ok: false,
        error: error.message,
        code: error.code,
      });
    }
  }

  console.log('\nResumo:');
  for (const r of results) {
    if (r.ok) console.log(`  ✓ ${r.name} → ${r.id} (${r.status})`);
    else console.log(`  ✗ ${r.name} → ${r.code || 'error'}: ${r.error}`);
  }

  const failed = results.filter((r) => !r.ok).length;
  if (failed) {
    process.exitCode = 1;
    console.log(
      '\nAlguns templates falharam. Se já existem, liste no dashboard ou delete e rode de novo.'
    );
  } else {
    console.log(
      '\nAguarde aprovação Meta (pending → approved) no dashboard Tyxter antes de enviar.'
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
