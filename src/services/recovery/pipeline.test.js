const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyPipelineStage, buildPipeline } = require('./pipeline');

const contactedAt = new Date('2026-12-01T10:00:00Z');
const base = { contactedAt, clientId: 'c1', _id: 'a1', type: 'due_return', clientName: 'Ana' };

test('sem contato não entra no acompanhamento', () => {
  assert.equal(classifyPipelineStage({ ...base, contactedAt: null, status: 'pending' }), null);
});

test('cada status vira a etapa certa', () => {
  assert.equal(classifyPipelineStage({ ...base, status: 'pending', outcome: 'contacted' }), 'talking');
  assert.equal(classifyPipelineStage({ ...base, status: 'done', outcome: 'scheduled' }), 'scheduled');
  assert.equal(classifyPipelineStage({ ...base, status: 'snoozed', outcome: 'no_answer' }), 'no_answer');
  assert.equal(classifyPipelineStage({ ...base, status: 'snoozed', outcome: 'contacted' }), 'snoozed');
  assert.equal(classifyPipelineStage({ ...base, status: 'dismissed', outcome: 'lost' }), 'lost');
  assert.equal(classifyPipelineStage({ ...base, status: 'done', outcome: 'won' }), 'purchased');
  assert.equal(classifyPipelineStage({ ...base, status: 'done', outcome: null }), null);
});

test('venda depois do contato vence qualquer etapa', () => {
  assert.equal(classifyPipelineStage({ ...base, status: 'dismissed', outcome: 'lost' }, { value: 100 }), 'purchased');
});

test('uma linha por pessoa (a ação mais recente) e somas por etapa', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  const actions = [
    { ...base, _id: 'a2', status: 'snoozed', outcome: 'no_answer', snoozedUntil: new Date('2026-12-05'), expectedValue: 300 },
    { ...base, _id: 'a1', status: 'pending', outcome: 'contacted' },
    { ...base, _id: 'b1', clientId: 'c2', clientName: 'Bia', status: 'pending', outcome: 'contacted' },
  ];
  const sales = new Map([['c2:b1', { createdAt: new Date('2026-12-03'), value: 450 }]]);
  const stages = buildPipeline(actions, sales, { now });
  const get = (k) => stages.find((s) => s.key === k);
  assert.equal(get('no_answer').count, 1);
  assert.equal(get('no_answer').items[0].backInList, true);
  assert.equal(get('talking').count, 0);
  assert.equal(get('purchased').count, 1);
  assert.equal(get('purchased').value, 450);
});
