const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  parsePeriodKey,
  periodRange,
  previousPeriodKey,
  nextPeriodKey,
  sameLastYearKey,
  currentPeriodKey,
  isPartialPeriod,
  comparisonWindows,
  spMonthKey,
  spDateKey,
} = require('./checkupPeriod');

describe('parsePeriodKey', () => {
  it('aceita os quatro tipos', () => {
    assert.deepEqual(parsePeriodKey('M:2026-11'), { type: 'M', year: 2026, index: 11 });
    assert.deepEqual(parsePeriodKey('Q:2026-Q4'), { type: 'Q', year: 2026, index: 4 });
    assert.deepEqual(parsePeriodKey('S:2026-S2'), { type: 'S', year: 2026, index: 2 });
    assert.deepEqual(parsePeriodKey('Y:2026'), { type: 'Y', year: 2026, index: 1 });
    assert.deepEqual(parsePeriodKey('q:2026-q1'), { type: 'Q', year: 2026, index: 1 });
  });

  it('rejeita chaves inválidas', () => {
    for (const key of ['', 'M:2026-13', 'M:2026-00', 'Q:2026-Q5', 'S:2026-S3', 'X:2026', 'Y:26', null]) {
      assert.equal(parsePeriodKey(key), null, String(key));
    }
  });
});

describe('periodRange', () => {
  it('mês começa à meia-noite de São Paulo (03:00 UTC)', () => {
    const r = periodRange('M:2026-11');
    assert.equal(r.start.toISOString(), '2026-11-01T03:00:00.000Z');
    assert.equal(r.end.toISOString(), '2026-12-01T02:59:59.999Z');
    assert.deepEqual(r.months, ['2026-11']);
    assert.equal(r.label, 'Novembro 2026');
  });

  it('dezembro termina no ano seguinte em UTC', () => {
    const r = periodRange('M:2026-12');
    assert.equal(r.end.toISOString(), '2027-01-01T02:59:59.999Z');
  });

  it('trimestre, semestre e ano cobrem os meses certos', () => {
    assert.deepEqual(periodRange('Q:2026-Q4').months, ['2026-10', '2026-11', '2026-12']);
    assert.deepEqual(periodRange('S:2026-S1').months, ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
    assert.equal(periodRange('Y:2026').months.length, 12);
    assert.equal(periodRange('Q:2026-Q4').label, '4º trimestre 2026');
    assert.equal(periodRange('S:2026-S2').label, '2º semestre 2026');
  });

  it('fevereiro de ano bissexto', () => {
    const r = periodRange('M:2028-02');
    assert.equal(r.end.toISOString(), '2028-03-01T02:59:59.999Z');
  });
});

describe('navegação entre períodos', () => {
  it('anterior e próximo atravessam a virada do ano', () => {
    assert.equal(previousPeriodKey('M:2026-01'), 'M:2025-12');
    assert.equal(nextPeriodKey('M:2026-12'), 'M:2027-01');
    assert.equal(previousPeriodKey('Q:2026-Q1'), 'Q:2025-Q4');
    assert.equal(previousPeriodKey('S:2026-S1'), 'S:2025-S2');
    assert.equal(previousPeriodKey('Y:2026'), 'Y:2025');
    assert.equal(nextPeriodKey('Q:2026-Q4'), 'Q:2027-Q1');
  });

  it('mesmo período do ano anterior', () => {
    assert.equal(sameLastYearKey('Q:2026-Q3'), 'Q:2025-Q3');
    assert.equal(sameLastYearKey('M:2026-02'), 'M:2025-02');
  });
});

describe('fuso de São Paulo', () => {
  it('venda às 01:00 UTC de 1º de dezembro ainda é novembro em SP', () => {
    assert.equal(spMonthKey(new Date('2026-12-01T01:00:00Z')), '2026-11');
    assert.equal(spDateKey(new Date('2026-12-01T01:00:00Z')), '2026-11-30');
    assert.equal(spMonthKey(new Date('2026-12-01T03:00:00Z')), '2026-12');
  });

  it('currentPeriodKey usa o mês de SP', () => {
    const now = new Date('2026-07-01T02:00:00Z'); // 30/06 23h em SP
    assert.equal(currentPeriodKey('M', now), 'M:2026-06');
    assert.equal(currentPeriodKey('Q', now), 'Q:2026-Q2');
    assert.equal(currentPeriodKey('S', now), 'S:2026-S1');
    assert.equal(currentPeriodKey('Y', now), 'Y:2026');
  });
});

describe('comparisonWindows', () => {
  it('período fechado compara períodos inteiros', () => {
    const w = comparisonWindows('M:2026-10', new Date('2026-12-15T12:00:00Z'));
    assert.equal(w.partial, false);
    assert.equal(w.current.end.toISOString(), '2026-11-01T02:59:59.999Z');
    assert.equal(w.previous.start.toISOString(), '2026-09-01T03:00:00.000Z');
    assert.equal(w.lastYear.start.toISOString(), '2025-10-01T03:00:00.000Z');
  });

  it('período em andamento corta as comparações na mesma fração', () => {
    const now = new Date('2026-12-15T15:00:00Z');
    assert.equal(isPartialPeriod('M:2026-12', now), true);
    const w = comparisonWindows('M:2026-12', now);
    assert.equal(w.partial, true);
    assert.ok(w.elapsedRatio > 0.4 && w.elapsedRatio < 0.5);
    assert.equal(w.current.end.getTime(), now.getTime());
    // novembro cortado perto da metade do mês
    assert.equal(spDateKey(w.previous.end), '2026-11-15');
  });
});
