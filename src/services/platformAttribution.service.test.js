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
