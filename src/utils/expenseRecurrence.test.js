const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { occurrenceKeys, countOccurrences } = require('./expenseRecurrence');

const range = (start, end) => [
  new Date(`${start}T00:00:00.000Z`),
  new Date(`${end}T23:59:59.999Z`),
];

describe('vencimentos de gasto recorrente', () => {
  it('conta uma parcela por mês, inclusive o mês inicial e o final', () => {
    const [start, end] = range('2026-01-01', '2026-03-31');
    assert.deepEqual(
      occurrenceKeys('2026-01-15', '2026-03-15', start, end),
      ['2026-01-15', '2026-02-15', '2026-03-15']
    );
  });

  it('não inclui o mês cujo dia de vencimento passou da data final', () => {
    const [start, end] = range('2026-01-01', '2026-03-31');
    assert.equal(countOccurrences('2026-01-15', '2026-03-10', start, end), 2);
  });

  it('recorrência sem fim só entra quando o vencimento cai no período', () => {
    const [start, end] = range('2026-02-01', '2026-02-28');
    assert.equal(countOccurrences('2026-01-10', null, start, end), 1);
    const [earlyStart, earlyEnd] = range('2026-02-01', '2026-02-09');
    assert.equal(countOccurrences('2026-01-10', null, earlyStart, earlyEnd), 0);
  });

  it('ajusta o dia 31 para o último dia de fevereiro', () => {
    const [start, end] = range('2026-02-01', '2026-02-28');
    assert.deepEqual(occurrenceKeys('2026-01-31', null, start, end), ['2026-02-28']);
  });
});
