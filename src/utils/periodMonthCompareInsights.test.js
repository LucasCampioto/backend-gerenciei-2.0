const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildPeriodMonthCompareInsights } = require('./periodMonthCompareInsights');

function basePayload(overrides = {}) {
  return {
    filters: {
      days: 15,
      periodA: { label: 'Março/2026' },
      periodB: { label: 'Abril/2026' },
    },
    sideA: { quantidadeVendas: 20, faturamentoLiquido: 10000, ticketMedio: 500, lucro: 4000, gastos: 2000 },
    sideB: { quantidadeVendas: 12, faturamentoLiquido: 6000, ticketMedio: 500, lucro: 1500, gastos: 2500 },
    deltas: {
      faturamentoLiquido: { percent: -40, absolute: -4000 },
      quantidadeVendas: { percent: -40, absolute: -8 },
      ticketMedio: { percent: 0, absolute: 0 },
      lucro: { percent: -62.5, absolute: -2500 },
      gastos: { percent: 25, absolute: 500 },
      comissao: { percent: -10, absolute: -200 },
    },
    procedures: [
      { procedureName: 'Preenchimento labial', revenueA: 5000, revenueB: 2000, deltaRevenue: -3000, qtyA: 6, qtyB: 2 },
      { procedureName: 'Design com henna', revenueA: 800, revenueB: 900, deltaRevenue: 100, qtyA: 20, qtyB: 22 },
      { procedureName: 'Curso toxina', revenueA: 9000, revenueB: 1000, deltaRevenue: -8000, qtyA: 3, qtyB: 1 },
    ],
    ...overrides,
  };
}

test('behind principal with volume drop prioritizes volume driver', () => {
  const result = buildPeriodMonthCompareInsights(basePayload());
  assert.equal(result.summary.winner, 'reference');
  assert.ok(result.summary.drivers.includes('volume'));
  assert.ok(result.items.some((i) => i.id === 'driver-volume-down'));
  assert.equal(result.items.some((i) => /playbook/i.test(`${i.title} ${i.detail} ${i.ctaPath}`)), false);
});

test('ticket drop produces ticket driver without playbook language', () => {
  const result = buildPeriodMonthCompareInsights(basePayload({
    sideB: { quantidadeVendas: 20, faturamentoLiquido: 7000, ticketMedio: 350, lucro: 2000, gastos: 2000 },
    deltas: {
      faturamentoLiquido: { percent: -30, absolute: -3000 },
      quantidadeVendas: { percent: 0, absolute: 0 },
      ticketMedio: { percent: -30, absolute: -150 },
      lucro: { percent: -50, absolute: -2000 },
      gastos: { percent: 0, absolute: 0 },
      comissao: { percent: 0, absolute: 0 },
    },
  }));
  assert.ok(result.items.some((i) => i.id === 'driver-ticket-down'));
  assert.equal(result.items.some((i) => /upsell|playbook|reativ/i.test(`${i.title} ${i.detail}`)), false);
});

test('courses are ignored in mix highlights', () => {
  const result = buildPeriodMonthCompareInsights(basePayload());
  const mix = result.items.find((i) => i.id === 'mix-lost');
  assert.ok(mix);
  assert.equal(/curso/i.test(mix.detail), false);
  assert.ok(/Preenchimento/i.test(mix.detail));
});

test('principal ahead yields positive headline and procedure gains', () => {
  const result = buildPeriodMonthCompareInsights(basePayload({
    sideB: { quantidadeVendas: 28, faturamentoLiquido: 14000, ticketMedio: 500, lucro: 6000, gastos: 2000 },
    deltas: {
      faturamentoLiquido: { percent: 40, absolute: 4000 },
      quantidadeVendas: { percent: 40, absolute: 8 },
      ticketMedio: { percent: 0, absolute: 0 },
      lucro: { percent: 50, absolute: 2000 },
      gastos: { percent: 0, absolute: 0 },
      comissao: { percent: 10, absolute: 100 },
    },
    procedures: [
      { procedureName: 'Toxina', revenueA: 3000, revenueB: 7000, deltaRevenue: 4000, qtyA: 4, qtyB: 8 },
    ],
  }));
  assert.equal(result.summary.winner, 'principal');
  assert.equal(result.items.find((i) => i.id === 'headline')?.severity, 'positive');
  assert.ok(result.items.some((i) => i.id === 'mix-gain'));
  assert.equal(result.items.some((i) => /playbook/i.test(`${i.ctaPath} ${i.detail}`)), false);
});
