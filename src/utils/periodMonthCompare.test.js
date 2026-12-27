const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  buildFirstNDaysRange,
  assertDistinctMonths,
  buildDelta,
  lastDayOfMonth,
} = require('./periodMonthCompare');

test('lastDayOfMonth handles February non-leap and leap', () => {
  assert.equal(lastDayOfMonth(2025, 2), 28);
  assert.equal(lastDayOfMonth(2024, 2), 29);
});

test('buildFirstNDaysRange uses first 5 days of January', () => {
  const range = buildFirstNDaysRange(2026, 1, 5);
  assert.equal(range.endDay, 5);
  assert.equal(range.rangeLabel, '01–05/01/2026');
  assert.ok(range.start < range.end);
});

test('buildFirstNDaysRange clamps Feb 30 to last day of month', () => {
  const range = buildFirstNDaysRange(2025, 2, 30);
  assert.equal(range.endDay, 28);
  assert.equal(range.rangeLabel, '01–28/02/2025');
});

test('buildFirstNDaysRange rejects invalid days', () => {
  assert.throws(() => buildFirstNDaysRange(2026, 3, 7), /Dias deve ser/);
});

test('assertDistinctMonths rejects same month', () => {
  const a = buildFirstNDaysRange(2026, 3, 15);
  const b = buildFirstNDaysRange(2026, 3, 15);
  assert.throws(() => assertDistinctMonths(a, b), /dois meses distintos/);
});

test('buildDelta B minus A', () => {
  assert.deepEqual(buildDelta(150, 100), { absolute: 50, percent: 50 });
  assert.deepEqual(buildDelta(50, 0), { absolute: 50, percent: 100 });
  assert.deepEqual(buildDelta(0, 0), { absolute: 0, percent: 0 });
});
