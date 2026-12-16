const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { periodRange } = require('../checkupPeriod');
const { expenseEntriesInWindow, summarizeExpenses } = require('./expenses');
const { buildDre, breakEvenMonthlyRevenue, buildMonthlySeries } = require('./dre');
const { buildCostBreakdown, monthlyBaselineByCategory } = require('./costs');
const { computeHealthScore, buildSignals, linearPoints } = require('./score');
const { buildDataQuality } = require('./dataQuality');
const { buildRuleAnalysis } = require('./ruleAnalysis');
const { expenseCostType } = require('../../constants/expenseCategories');
const { pct, variation } = require('./math');

const Q4 = periodRange('Q:2026-Q4');

describe('math', () => {
  it('pct e variation sem base retornam null', () => {
    assert.equal(pct(10, 0), null);
    assert.equal(variation(10, 0), null);
    assert.equal(variation(110, 100), 10);
    assert.equal(variation(-50, -100), 50);
  });
});

describe('expenses', () => {
  it('gasto recorrente conta uma vez por vencimento no período', () => {
    const rent = { value: 3000, category: 'Aluguel', recurrence: 'always', recurrenceStart: new Date('2026-01-05T00:00:00Z') };
    const entries = expenseEntriesInWindow(rent, Q4.start, Q4.end);
    assert.deepEqual(entries.map((e) => e.month), ['2026-10', '2026-11', '2026-12']);
  });

  it('recorrência com fim para no último vencimento', () => {
    const lease = { value: 500, category: 'Equipamento', recurrence: 'until', recurrenceStart: new Date('2026-09-10T00:00:00Z'), recurrenceEnd: new Date('2026-11-10T00:00:00Z') };
    assert.equal(expenseEntriesInWindow(lease, Q4.start, Q4.end).length, 2);
  });

  it('vencimento no dia 1º não vaza para o mês anterior', () => {
    const rent = { value: 1000, category: 'Aluguel', recurrence: 'always', recurrenceStart: new Date('2026-01-01T00:00:00Z') };
    const nov = periodRange('M:2026-11');
    assert.deepEqual(expenseEntriesInWindow(rent, nov.start, nov.end).map((e) => e.month), ['2026-11']);
  });

  it('gasto único usa o mês de SP da criação', () => {
    const once = { value: 200, category: 'Material', recurrence: 'once', createdAt: new Date('2026-10-01T01:00:00Z') };
    // 30/09 22h em SP: fora do 4º trimestre
    assert.equal(expenseEntriesInWindow(once, Q4.start, Q4.end).length, 0);
  });

  it('summarizeExpenses separa fixo e variável', () => {
    const summary = summarizeExpenses([
      { value: 3000, category: 'Aluguel', recurrence: 'always', recurrenceStart: new Date('2026-01-05T00:00:00Z') },
      { value: 800, category: 'Material', recurrence: 'once', createdAt: new Date('2026-11-10T15:00:00Z') },
    ], Q4.start, Q4.end);
    assert.equal(summary.total, 9800);
    assert.equal(summary.fixo, 9000);
    assert.equal(summary.variavel, 800);
    assert.equal(summary.byMonth['2026-11'], 3800);
    assert.equal(summary.byMonthCategory['2026-11'].Material, 800);
  });

  it('categoria desconhecida é fixa', () => {
    assert.equal(expenseCostType('Material'), 'variavel');
    assert.equal(expenseCostType('Qualquer'), 'fixo');
  });
});

const SALES = { receita: 20000, descontos: 1000, descontosCupom: 400, taxas: 600, comissoes: 3000, vendas: 100 };
const EXPENSES = { total: 9800, fixo: 9000, variavel: 800 };

describe('dre', () => {
  it('cascata fecha a conta', () => {
    const dre = buildDre(SALES, EXPENSES);
    assert.equal(dre.faturamentoBruto, 21000);
    assert.equal(dre.margemContribuicao, 20000 - 600 - 3000 - 800);
    assert.equal(dre.lucro, 15600 - 9000);
    assert.equal(dre.margemLiquidaPct, 33);
    assert.equal(dre.ticketMedio, 200);
  });

  it('sem vendas não divide por zero', () => {
    const dre = buildDre({}, { total: 500, fixo: 500, variavel: 0 });
    assert.equal(dre.lucro, -500);
    assert.equal(dre.margemLiquidaPct, null);
    assert.equal(dre.ticketMedio, 0);
  });

  it('ponto de equilíbrio mensal', () => {
    const dre = buildDre(SALES, EXPENSES);
    // fixos 3000/mês; sobra 78% da receita
    assert.equal(breakEvenMonthlyRevenue(dre, 3), Math.round((3000 / 0.78) * 100) / 100);
    assert.equal(breakEvenMonthlyRevenue(buildDre({ receita: 100, comissoes: 200, vendas: 1 }, EXPENSES), 3), null);
  });

  it('série mensal e margem média', () => {
    const out = buildMonthlySeries(
      ['2026-10', '2026-11', '2026-12'],
      { '2026-10': { receita: 10000, vendas: 50 }, '2026-11': { receita: 5000, vendas: 25 } },
      { byMonth: {}, byMonthCategory: { '2026-10': { Aluguel: 3000 }, '2026-11': { Aluguel: 3000 }, '2026-12': { Aluguel: 3000 } } },
      expenseCostType
    );
    assert.equal(out.series.length, 3);
    assert.equal(out.series[0].margemLiquidaPct, 70);
    assert.equal(out.series[1].margemLiquidaPct, 40);
    assert.equal(out.margemMediaPct, 55);
    assert.equal(out.melhorMes, '2026-10');
    assert.equal(out.series[2].lucro, -3000);
  });
});

describe('costs', () => {
  const dre = buildDre(SALES, EXPENSES);
  const expenses = { total: 9800, fixo: 9000, variavel: 800, byCategory: { Aluguel: 9000, Material: 800 } };

  it('categorias ordenadas e custos invisíveis', () => {
    const c = buildCostBreakdown({ dre, sales: SALES, expenses, previousExpenses: { byCategory: { Aluguel: 9000 } }, monthsElapsed: 3 });
    assert.equal(c.categorias[0].categoria, 'Aluguel');
    assert.equal(c.categorias[0].mensal, 3000);
    assert.equal(c.categorias[0].variacaoPct, 0);
    assert.equal(c.custosInvisiveis.total, 4600);
    assert.equal(c.custoPorAtendimento, (9800 + 600 + 3000) / 100);
    assert.equal(c.anomalias.length, 0);
  });

  it('detecta gasto acima da média', () => {
    const baseline = monthlyBaselineByCategory({ byMonth: { a: 1, b: 1 }, byCategory: { Material: 300, Aluguel: 6000 } });
    assert.deepEqual(baseline, { Material: 150, Aluguel: 3000 });
    const c = buildCostBreakdown({ dre, sales: SALES, expenses, baseline, monthsElapsed: 3 });
    // Material: 266,67/mês vs 150 → +77%, mas diferença mensal 116 ≥ 100
    assert.equal(c.anomalias.length, 1);
    assert.equal(c.anomalias[0].categoria, 'Material');
  });
});

describe('score', () => {
  it('pontuação linear nos dois sentidos', () => {
    assert.equal(linearPoints(30, 0, 30, 35), 35);
    assert.equal(linearPoints(-5, 0, 30, 35), 0);
    assert.equal(linearPoints(40, 90, 40, 20), 20);
    assert.equal(linearPoints(null, 0, 1, 1), null);
  });

  it('sem receita não tem nota', () => {
    assert.equal(computeHealthScore({ dre: buildDre({}, {}) }).score, null);
  });

  it('ignora componentes sem dado e reescala', () => {
    const dre = buildDre(SALES, EXPENSES);
    const s = computeHealthScore({ dre, previousDre: null, clientes: null });
    assert.ok(s.score >= 0 && s.score <= 100);
    assert.equal(s.componentes.find((c) => c.id === 'crescimento').pontos, null);
  });

  it('alertas de prejuízo e queda vêm primeiro', () => {
    const prev = buildDre(SALES, EXPENSES);
    const cur = buildDre({ receita: 10000, vendas: 50 }, { total: 12000, fixo: 12000, variavel: 0 });
    const { alertas, positivos } = buildSignals({ dre: cur, previousDre: prev, costs: { anomalias: [] } });
    assert.equal(alertas[0].id, 'prejuizo');
    assert.match(alertas[0].title, /fechou/);
    assert.ok(alertas.some((a) => a.id === 'receita_caiu'));
    assert.equal(positivos.length, 0);
  });

  it('período em andamento não diz que "fechou" no prejuízo', () => {
    const cur = buildDre({ receita: 1000, vendas: 5 }, { total: 3000, fixo: 3000, variavel: 0 });
    const { alertas } = buildSignals({ dre: cur, partial: true });
    assert.match(alertas[0].title, /Até agora/);
  });
});

describe('dataQuality', () => {
  it('avisa período parcial e mês sem gastos', () => {
    const dre = buildDre(SALES, EXPENSES);
    const out = buildDataQuality({
      partial: true,
      dre,
      series: [{ month: '2026-10', receita: 100, gastos: 0 }, { month: '2026-11', receita: 100, gastos: 50 }],
      vendasSemClientePct: 10,
    });
    assert.deepEqual(out.map((o) => o.id), ['periodo_parcial', 'meses_sem_gastos']);
    assert.match(out[1].message, /outubro\/2026/);
  });

  it('sem gastos no período', () => {
    const out = buildDataQuality({ partial: false, dre: buildDre(SALES, {}), series: [], vendasSemClientePct: 80 });
    assert.deepEqual(out.map((o) => o.id), ['sem_gastos', 'vendas_sem_cliente']);
  });
});

describe('ruleAnalysis', () => {
  it('resumo cita receita, lucro e nota', () => {
    const dre = buildDre(SALES, EXPENSES);
    const out = buildRuleAnalysis({
      period: { label: '4º trimestre 2026', partial: false },
      dre,
      comparisons: { anterior: { receitaPct: 12.5 } },
      score: { score: 80, status: 'saudavel' },
      signals: { positivos: [], alertas: [{ id: 'anomalia_Material', title: 'X', detail: 'Y', impactBRL: 10, ctaPath: '/gastos' }] },
      costs: { categorias: [] },
    });
    assert.match(out.summary, /4º trimestre 2026/);
    assert.match(out.summary, /\+12,5%/);
    assert.match(out.summary, /80\/100/);
    assert.equal(out.recommendations[0].ctaPath, '/gastos');
    assert.equal(out.recommendations[0].title, 'Baixar o custo com material');
    assert.equal(out.recommendations[0].steps.length, 3);
    assert.match(out.recommendations[0].steps[0], /fornecedor/);
  });
});
