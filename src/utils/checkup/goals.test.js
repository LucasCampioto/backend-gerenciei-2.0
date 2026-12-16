const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  seasonalWeights,
  weekdayWeights,
  distributeAnnual,
  dailyTargets,
  buildGoalPeriods,
  periodProgress,
  buildGoalOverview,
  goalProgressForPeriodKey,
  yearDateKeys,
} = require('./goals');
const { sum, round2 } = require('./math');

const equal12 = Array(12).fill(1 / 12);
// 15h em São Paulo (18h UTC).
const spAt = (day, hourSp = 15) => new Date(`${day}T${String(hourSp + 3).padStart(2, '0')}:00:00Z`);

describe('goals: pesos', () => {
  it('menos de 6 meses com venda divide por igual', () => {
    const r = seasonalWeights([100, 200, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(r.source, 'igual');
    assert.ok(r.weights.every((w) => Math.abs(w - 1 / 12) < 1e-12));
  });

  it('sazonalidade preenche meses sem venda com a média e soma 1', () => {
    const r = seasonalWeights([100, 100, 100, 100, 100, 100, 0, 0, 0, 0, 0, 400]);
    assert.equal(r.source, 'sazonal');
    assert.ok(Math.abs(sum(r.weights) - 1) < 1e-12);
    assert.ok(r.weights[11] > r.weights[0]);
    assert.ok(r.weights[6] > 0);
  });

  it('dia da semana sem venda fica com peso zero', () => {
    const w = weekdayWeights([0, 100, 100, 100, 100, 100, 50]);
    assert.equal(w[0], 0);
    assert.ok(Math.abs(sum(w) - 7) < 1e-9);
    assert.deepEqual(weekdayWeights([]), Array(7).fill(1));
  });
});

describe('goals: distribuição', () => {
  it('soma exatamente a meta anual', () => {
    const d = distributeAnnual(2026, 100000, equal12);
    assert.equal(round2(sum(d.map((m) => m.meta))), 100000);
    assert.equal(d.length, 12);
  });

  it('mês ajustado fica fixo e o resto se redistribui', () => {
    const d = distributeAnnual(2026, 120000, equal12, { '2026-12': 21000 });
    assert.equal(d[11].meta, 21000);
    assert.equal(d[11].locked, true);
    assert.equal(d[0].meta, 9000);
    assert.equal(round2(sum(d.map((m) => m.meta))), 120000);
  });

  it('ajustes acima da meta anual geram erro 400', () => {
    assert.throws(
      () => distributeAnnual(2026, 10000, equal12, { '2026-01': 8000, '2026-02': 5000 }),
      (err) => err.statusCode === 400
    );
    assert.throws(() => distributeAnnual(2026, 0, equal12), (err) => err.statusCode === 400);
  });

  it('meta diária soma a meta do mês e respeita domingo fechado', () => {
    const metas = Array(12).fill(1000);
    const t = dailyTargets(2028, metas, weekdayWeights([0, 1, 1, 1, 1, 1, 1]));
    const feb = Object.entries(t).filter(([k]) => k.startsWith('2028-02'));
    assert.equal(feb.length, 29); // bissexto
    assert.ok(Math.abs(sum(feb.map(([, v]) => v)) - 1000) < 1e-6);
    assert.equal(t['2028-02-06'], 0); // domingo
  });
});

describe('goals: períodos', () => {
  const p = buildGoalPeriods(2026);

  it('quinzenas e semanas cobrem o ano inteiro sem sobrepor', () => {
    const days = yearDateKeys(2026);
    for (const list of [p.fortnights, p.weeks, p.months, p.quarters, p.semesters]) {
      const covered = list.flatMap((x) => days.filter((d) => d >= x.start && d <= x.end));
      assert.deepEqual(covered, days);
    }
    assert.equal(p.fortnights.length, 24);
    assert.equal(p.fortnights[3].end, '2026-02-28');
  });

  it('semana de segunda a domingo, cortada na virada do ano', () => {
    // 01/01/2026 é quinta-feira.
    assert.equal(p.weeks[0].start, '2026-01-01');
    assert.equal(p.weeks[0].end, '2026-01-04');
    assert.equal(p.weeks[1].start, '2026-01-05');
    const lastWeek = p.weeks[p.weeks.length - 1];
    assert.equal(lastWeek.end, '2026-12-31');
    // Semana que cruza mês: 26/01 a 01/02.
    assert.ok(p.weeks.some((w) => w.start === '2026-01-26' && w.end === '2026-02-01'));
  });
});

describe('goals: progresso', () => {
  const period = { key: 'X', label: 'x', start: '2026-03-01', end: '2026-03-10' };
  const targets = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [`2026-03-${String(i + 1).padStart(2, '0')}`, 100])
  );

  it('fechado: batida e não batida', () => {
    const hit = periodProgress(period, targets, { '2026-03-02': 1200 }, '2026-03-20');
    assert.equal(hit.status, 'batida');
    assert.equal(hit.excedente, 200);
    const miss = periodProgress(period, targets, { '2026-03-02': 700 }, '2026-03-20');
    assert.equal(miss.status, 'nao_batida');
    assert.equal(miss.falta, 300);
    assert.equal(miss.pct, 70);
  });

  it('futuro só mostra a meta', () => {
    const r = periodProgress(period, targets, {}, '2026-02-01');
    assert.equal(r.status, 'futura');
    assert.equal(r.meta, 1000);
  });

  it('andamento: ritmo, projeção e por dia restante', () => {
    // Hoje = dia 6 com o dia inteiro decorrido: esperado 600.
    const late = periodProgress(period, targets, { '2026-03-01': 400 }, '2026-03-06', 1);
    assert.equal(late.status, 'atrasada');
    assert.equal(late.esperadoAteHoje, 600);
    assert.equal(late.projecao, round2((400 / 600) * 1000));
    assert.equal(late.diasRestantes, 5);
    assert.equal(late.porDiaRestante, 120);
    assert.equal(periodProgress(period, targets, { '2026-03-01': 610 }, '2026-03-06', 1).status, 'no_ritmo');
    assert.equal(periodProgress(period, targets, { '2026-03-01': 700 }, '2026-03-06', 1).status, 'adiantada');
    assert.equal(periodProgress(period, targets, { '2026-03-01': 1000 }, '2026-03-06', 1).status, 'batida');
  });

  it('sem nada esperado ainda não divide por zero', () => {
    const r = periodProgress(period, targets, {}, '2026-03-01', 0);
    assert.equal(r.status, 'no_ritmo');
    assert.equal(r.projecao, null);
  });
});

describe('goals: visão do ano', () => {
  it('sem meta devolve sugestões a partir do ano anterior', () => {
    const o = buildGoalOverview({ year: 2026, annualTarget: null, prevYearByMonth: Array(12).fill(10000) });
    assert.equal(o.hasGoal, false);
    assert.equal(o.suggestion.prevYearRevenue, 120000);
    assert.deepEqual(o.suggestion.sugestoes.map((s) => s.valor), [126000, 132000, 144000]);
    assert.equal(o.suggestion.baseAnualizada, null);
  });

  it('padrão divide por igual; sazonalidade só quando escolhida', () => {
    const prev = [8, 8, 9, 9, 10, 10, 10, 10, 11, 11, 12, 14].map((v) => v * 1000);
    const base = { year: 2027, annualTarget: 120000, prevYearByMonth: prev, now: spAt('2026-12-15') };
    const igual = buildGoalOverview(base);
    assert.equal(igual.distribution, 'igual');
    assert.ok(igual.months.every((m) => m.meta === 10000));
    assert.equal(igual.suggestion.sazonalidadeDisponivel, true);
    const sazonal = buildGoalOverview({ ...base, distribution: 'sazonal' });
    assert.equal(sazonal.distribution, 'sazonal');
    assert.ok(sazonal.months[11].meta > sazonal.months[0].meta);
    const semHistorico = buildGoalOverview({ ...base, prevYearByMonth: [], distribution: 'sazonal' });
    assert.equal(semHistorico.distribution, 'igual');
  });

  it('ano anterior incompleto: sugestão anualizada', () => {
    const prev = [0, 0, 0, 0, 0, 0, 10000, 10000, 10000, 10000, 10000, 10000];
    const o = buildGoalOverview({ year: 2026, annualTarget: null, prevYearByMonth: prev });
    assert.equal(o.suggestion.prevYearRevenue, 60000);
    assert.equal(o.suggestion.prevYearMonths, 6);
    assert.equal(o.suggestion.baseAnualizada, 120000);
    assert.equal(o.suggestion.sugestoes[1].valor, 132000);
  });

  it('todas as visões somam a meta anual e o realizado bate', () => {
    const actualByDay = { '2026-01-10': 5000, '2026-06-30': 3000, '2026-12-01': 1000 };
    const o = buildGoalOverview({
      year: 2026,
      annualTarget: 120000,
      overrides: { '2026-12': 15000 },
      prevYearByMonth: [8, 8, 9, 9, 10, 10, 10, 10, 11, 11, 12, 14].map((v) => v * 1000),
      revenueByWeekday: [0, 10, 10, 10, 10, 10, 5],
      actualByDay,
      now: spAt('2026-12-15'),
    });
    assert.equal(o.hasGoal, true);
    for (const list of [o.months, o.quarters, o.semesters, o.fortnights, o.weeks]) {
      assert.ok(Math.abs(sum(list.map((x) => x.meta)) - 120000) < 0.5, 'soma das metas');
      assert.equal(round2(sum(list.map((x) => x.realizado))), 9000);
    }
    assert.equal(o.daily.length, 365);
    assert.ok(Math.abs(sum(o.daily.map((d) => d[1])) - 120000) < 1);
    assert.equal(round2(sum(o.daily.map((d) => d[2]))), 9000);
    assert.equal(o.months[11].meta, 15000);
    assert.equal(o.months[11].locked, true);
    assert.equal(o.months[11].fase, 'andamento');
    assert.equal(o.months[0].fase, 'fechado');
    assert.equal(o.current.mes.key, 'M:2026-12');
    assert.equal(o.current.trimestre.key, 'Q:2026-Q4');
    assert.ok(o.current.semana.start <= '2026-12-15' && o.current.semana.end >= '2026-12-15');
    assert.equal(o.replan.mesesRestantes, 1);
    assert.equal(o.replan.faltaAno, 111000);

    const nov = goalProgressForPeriodKey(o, 'M:2026-11');
    assert.equal(nov.status, 'nao_batida');
    assert.equal(goalProgressForPeriodKey(o, 'Y:2026').fase, 'andamento');
    assert.equal(goalProgressForPeriodKey(o, 'M:2025-11'), null);
  });
});
