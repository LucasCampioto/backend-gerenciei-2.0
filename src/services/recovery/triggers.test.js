const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computeRecoveryCandidates } = require('./triggers');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-27T12:00:00Z').getTime();
const ago = (days) => new Date(NOW - days * DAY);

let seq = 0;
function oid() {
  seq += 1;
  return seq.toString(16).padStart(24, '0');
}

function client(extra = {}) {
  return { _id: oid(), name: 'Mariana Souza', phone: '11999990000', category: 'cliente', createdAt: ago(400), ...extra };
}

function sale(c, days, items) {
  return { clientId: c._id, createdAt: ago(days), netValue: 500, items };
}

function run(data) {
  return computeRecoveryCandidates(
    {
      clients: [],
      sales: [],
      procedures: [],
      activities: new Map(),
      simulations: [],
      noShows: [],
      campaignLeads: [],
      ...data,
      // regras esperam vendas da mais recente para a mais antiga
      sales: [...(data.sales || [])].sort((a, b) => b.createdAt - a.createdAt),
    },
    { now: NOW }
  );
}

const botox = { _id: oid(), name: 'Botox', returnAfterDays: 120, value: 1200, category: 'estetica', compatibleWith: [] };

test('due_return: retorno atrasado usa o prazo do procedimento', () => {
  const c = client();
  const [item] = run({ clients: [c], procedures: [botox], sales: [sale(c, 127, [{ procedureId: botox._id, procedureName: 'Botox', unitValue: 1200 }])] });
  assert.equal(item.trigger, 'due_return');
  assert.equal(item.status, 'overdue');
  assert.equal(item.group, 'Botox');
  assert.equal(item.procedureValue, 1200);
  assert.match(item.detail, /Botox há 127 dias \(ideal: 120\)/);
});

test('due_return: retorno que vence em até 14 dias aparece como "upcoming"', () => {
  const c = client();
  const [item] = run({ clients: [c], procedures: [botox], sales: [sale(c, 110, [{ procedureId: botox._id, procedureName: 'Botox' }])] });
  assert.equal(item.trigger, 'due_return');
  assert.equal(item.status, 'upcoming');
  assert.match(item.detail, /vence em 10 dias/);
});

test('due_return: fora da janela não entra como retorno', () => {
  const c = client();
  const items = run({ clients: [c], procedures: [botox], sales: [sale(c, 60, [{ procedureId: botox._id, procedureName: 'Botox' }])] });
  assert.ok(!items.some((i) => i.trigger === 'due_return'));
});

test('homecare_refill: produto usa returnAfterDays como duração', () => {
  const serum = { _id: oid(), name: 'Sérum C', category: 'produto', returnAfterDays: 45, value: 180 };
  const c = client();
  const [item] = run({ clients: [c], procedures: [serum], sales: [sale(c, 50, [{ procedureId: serum._id, procedureName: 'Sérum C' }])] });
  assert.equal(item.trigger, 'homecare_refill');
  assert.equal(item.procedureValue, 180);
});

test('simulation_open: simulação sem venda depois', () => {
  const c = client({ category: 'lead' });
  const [item] = run({ clients: [c], simulations: [{ clientId: c._id, procedure: 'Preenchimento labial', date: ago(5), saleCompleted: false }] });
  assert.equal(item.trigger, 'simulation_open');
  assert.match(item.detail, /Preenchimento labial há 5 dias/);
});

test('simulation_open: some quando há venda depois da simulação', () => {
  const c = client({ category: 'lead' });
  const items = run({
    clients: [c],
    simulations: [{ clientId: c._id, procedure: 'Preenchimento', date: ago(10), saleCompleted: false }],
    sales: [sale(c, 3, [{ procedureName: 'Preenchimento' }])],
  });
  assert.ok(!items.some((i) => i.trigger === 'simulation_open'));
});

test('no_show: falta sem venda nem contato depois', () => {
  const c = client();
  const [item] = run({ clients: [c], noShows: [{ clientId: c._id, eventStart: ago(4), markedAt: ago(4), eventTitle: 'Limpeza' }] });
  assert.equal(item.trigger, 'no_show');
  assert.match(item.detail, /Faltou em .* \(Limpeza\)/);
});

test('no_show: contato depois da falta tira da lista', () => {
  const c = client();
  const items = run({
    clients: [c],
    noShows: [{ clientId: c._id, eventStart: ago(4), markedAt: ago(4) }],
    activities: new Map([[c._id, { lastActivityAt: ago(1), types: [{ type: 'contact', createdAt: ago(1) }] }]]),
  });
  assert.ok(!items.some((i) => i.trigger === 'no_show'));
});

test('followup_due: data combinada vencida e sem contato depois', () => {
  const c = client({ category: 'lead', nextFollowUpAt: ago(2) });
  const [item] = run({ clients: [c] });
  assert.equal(item.trigger, 'followup_due');
});

test('proposal_stalled: proposta parada há 3+ dias', () => {
  const c = client({ category: 'lead', pipelineStage: 'negotiation', createdAt: ago(10) });
  const [item] = run({ clients: [c] });
  assert.equal(item.trigger, 'proposal_stalled');
  assert.match(item.detail, /negociação há 10 dias/);
});

test('form_followup: formulário recente sem contato depois', () => {
  const c = client({ category: 'lead', createdAt: ago(2) });
  const [item] = run({
    clients: [c],
    activities: new Map([[c._id, { lastActivityAt: ago(2), types: [{ type: 'form_response', createdAt: ago(2) }] }]]),
  });
  assert.equal(item.trigger, 'form_followup');
});

test('magnet_lead: lead de isca sem contato', () => {
  const c = client({ category: 'lead', createdAt: ago(3) });
  const [item] = run({ clients: [c], campaignLeads: [{ clientId: c._id, createdAt: ago(3), campaignTitle: 'Quiz da pele', leadMagnetType: 'quiz' }] });
  assert.equal(item.trigger, 'magnet_lead');
  assert.match(item.detail, /quiz "Quiz da pele"/);
});

test('stale_lead: lead sem contato há 7+ dias', () => {
  const c = client({ category: 'lead', createdAt: ago(12) });
  const [item] = run({ clients: [c] });
  assert.equal(item.trigger, 'stale_lead');
});

test('lost_retry: perdida há 60+ dias mostra o motivo', () => {
  const c = client({ category: 'lead', pipelineStage: 'lost', lostReason: 'preço', createdAt: ago(90) });
  const [item] = run({ clients: [c] });
  assert.equal(item.trigger, 'lost_retry');
  assert.match(item.detail, /motivo: preço/);
});

test('one_visit e inactive dependem do número de compras', () => {
  const once = client();
  const twice = client();
  const items = run({
    clients: [once, twice],
    sales: [
      sale(once, 60, [{ procedureName: 'Limpeza de pele' }]),
      sale(twice, 200, [{ procedureName: 'Limpeza de pele' }]),
      sale(twice, 300, [{ procedureName: 'Peeling' }]),
    ],
  });
  const byClient = new Map(items.map((i) => [i.clientId, i]));
  assert.equal(byClient.get(once._id).trigger, 'one_visit');
  assert.equal(byClient.get(twice._id).trigger, 'inactive');
  assert.equal(byClient.get(twice._id).group, '180+ dias');
});

test('next_procedure: sugere compatível ainda não comprado', () => {
  const skin = { _id: oid(), name: 'Skinbooster', value: 900, compatibleWith: [] };
  const limpeza = { _id: oid(), name: 'Limpeza de pele', value: 200, returnAfterDays: 400, compatibleWith: [skin._id] };
  const c = client();
  const [item] = run({ clients: [c], procedures: [limpeza, skin], sales: [sale(c, 40, [{ procedureId: limpeza._id, procedureName: 'Limpeza de pele' }])] });
  assert.equal(item.trigger, 'next_procedure');
  assert.equal(item.procedureName, 'Skinbooster');
  assert.equal(item.procedureValue, 900);
});

test('ask_referral: procedimento recente', () => {
  const c = client();
  const [item] = run({ clients: [c], procedures: [botox], sales: [sale(c, 10, [{ procedureId: botox._id, procedureName: 'Botox' }])] });
  assert.equal(item.trigger, 'ask_referral');
});

test('birthday: aniversário nos próximos 7 dias', () => {
  const c = client({ birthDate: new Date('1990-12-30T00:00:00Z') });
  const [item] = run({ clients: [c] });
  assert.equal(item.trigger, 'birthday');
  assert.match(item.detail, /30\/12/);
});

test('uma pessoa aparece uma vez, no motivo mais forte, com os outros em otherTriggers', () => {
  const c = client({ birthDate: new Date('1990-12-29T00:00:00Z') });
  const items = run({ clients: [c], procedures: [botox], sales: [sale(c, 130, [{ procedureId: botox._id, procedureName: 'Botox' }])] });
  assert.equal(items.length, 1);
  assert.equal(items[0].trigger, 'due_return');
  assert.ok(items[0].otherTriggers.includes('birthday'));
});

test('opt-out de WhatsApp nunca entra', () => {
  const c = client({ category: 'lead', createdAt: ago(20), whatsappOptOut: true });
  assert.equal(run({ clients: [c] }).length, 0);
});
