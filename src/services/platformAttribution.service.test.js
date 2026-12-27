const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  computeUpsellAttributedAmount,
  round2,
  withSuggestionId,
  WHATSAPP_KIND_TO_FEATURE,
} = require('./platformAttribution.service');

test('computeUpsellAttributedAmount allocates net value to matching procedure', () => {
  const sale = {
    netValue: 100,
    discount: 0,
    items: [
      { procedureId: 'aaa', procedureName: 'Design', totalValue: 60 },
      { procedureId: 'bbb', procedureName: 'Henna', totalValue: 40 },
    ],
  };
  const amount = computeUpsellAttributedAmount(sale, 'aaa');
  assert.equal(amount, 60);
});

test('computeUpsellAttributedAmount returns 0 when procedure not in sale', () => {
  const sale = {
    netValue: 80,
    discount: 0,
    items: [{ procedureId: 'bbb', procedureName: 'Henna', totalValue: 80 }],
  };
  assert.equal(computeUpsellAttributedAmount(sale, 'aaa'), 0);
});

test('withSuggestionId adds stable id when missing', () => {
  const item = withSuggestionId({ eventId: 'evt-1' });
  assert.ok(item.suggestionId);
  assert.equal(item.eventId, 'evt-1');
});

test('withSuggestionId preserves existing suggestionId', () => {
  const item = withSuggestionId({ suggestionId: 'fixed-id' });
  assert.equal(item.suggestionId, 'fixed-id');
});

test('WHATSAPP_KIND_TO_FEATURE maps known kinds', () => {
  assert.equal(WHATSAPP_KIND_TO_FEATURE.funnel_welcome, 'whatsapp_funnel_welcome');
  assert.equal(WHATSAPP_KIND_TO_FEATURE.inactive_return, 'whatsapp_inactive_return');
});

test('round2 rounds to two decimals', () => {
  assert.equal(round2(10.126), 10.13);
});

test('resolveWhatsAppAttribution only considers contacts up to 7 days before the sale', async () => {
  const PlatformTouchpoint = require('../models/PlatformTouchpoint');
  const { resolveWhatsAppAttribution, ATTRIBUTION_WINDOW_DAYS } = require('./platformAttribution.service');
  const original = PlatformTouchpoint.findOne;
  const saleDate = new Date('2026-12-20T12:00:00Z');
  // Simula o banco: devolve o contato só se a data estiver dentro do filtro.
  const fakeDb = (contactDate) => (query) => {
    const { $gte, $lte } = query.createdAt;
    const hit = contactDate >= $gte && contactDate <= $lte ? { _id: 'tp1', feature: 'whatsapp_recovery' } : null;
    return { sort: () => ({ lean: async () => hit }) };
  };
  try {
    assert.equal(ATTRIBUTION_WINDOW_DAYS, 7);
    PlatformTouchpoint.findOne = fakeDb(new Date('2026-12-15T12:00:00Z')); // 5 dias antes
    const inside = await resolveWhatsAppAttribution('u1', 'c1', saleDate);
    assert.equal(inside.feature, 'whatsapp_recovery');

    PlatformTouchpoint.findOne = fakeDb(new Date('2026-12-10T12:00:00Z')); // 10 dias antes
    const outside = await resolveWhatsAppAttribution('u1', 'c1', saleDate);
    assert.equal(outside, null);
  } finally {
    PlatformTouchpoint.findOne = original;
  }
});
