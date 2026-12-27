const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  rankMonths,
  classifyTicketBand,
  percentileSorted,
  buildContrastDiff,
  buildFallbackPlaybook,
  pickHighTicketAnchors,
  pickVolumeLeaders,
  isCourseProcedure,
  filterClientFacingProcedures,
  monthKey,
} = require('./winningMonthsFacts');

test('monthKey pads month', () => {
  assert.equal(monthKey(2026, 3), '2026-03');
  assert.equal(monthKey(2026, 11), '2026-11');
});

test('rankMonths analyzes up to 5 and displayTop is 3', () => {
  const summaries = [1, 2, 3, 4, 5, 6, 7, 8].map((m) => ({
    key: `2026-0${m}`,
    month: m,
    year: 2026,
    label: `M${m}`,
    faturamentoLiquido: m * 1000,
    quantidadeVendas: 10,
  }));
  const { top, displayTop, contrast } = rankMonths(summaries, {
    analyzeN: 5,
    displayN: 3,
    contrastN: 3,
  });
  assert.equal(top.length, 5);
  assert.equal(displayTop.length, 3);
  assert.equal(displayTop[0].faturamentoLiquido, 8000);
  assert.equal(contrast.length, 3);
  assert.equal(contrast[0].faturamentoLiquido, 1000);
});

test('rankMonths caps at available months', () => {
  const summaries = [
    { key: '2026-01', faturamentoLiquido: 100, quantidadeVendas: 1 },
    { key: '2026-02', faturamentoLiquido: 200, quantidadeVendas: 1 },
  ];
  const { top, displayTop, contrast } = rankMonths(summaries);
  assert.equal(top.length, 2);
  assert.equal(displayTop.length, 2);
  assert.equal(contrast.length, 0);
});

test('classifyTicketBand uses cuts', () => {
  assert.equal(classifyTicketBand(50, 100, 200), 'low');
  assert.equal(classifyTicketBand(150, 100, 200), 'mid');
  assert.equal(classifyTicketBand(250, 100, 200), 'high');
});

test('percentileSorted p33/p66', () => {
  const values = [10, 20, 30, 40, 50, 60, 70];
  assert.ok(percentileSorted(values, 33) <= 30);
  assert.ok(percentileSorted(values, 66) >= 40);
});

test('buildContrastDiff orders drivers', () => {
  const top = [
    { faturamentoLiquido: 10000, ticketMedio: 500, quantidadeVendas: 20, pctNewClients: 40, pctReturningClients: 60, pctUpsellRevenue: 15, pctReactivationRevenue: 10, pctHighTicket: 30, comissao: 1000 },
  ];
  const contrast = [
    { faturamentoLiquido: 4000, ticketMedio: 300, quantidadeVendas: 10, pctNewClients: 20, pctReturningClients: 80, pctUpsellRevenue: 2, pctReactivationRevenue: 1, pctHighTicket: 10, comissao: 800 },
  ];
  const diff = buildContrastDiff(top, contrast);
  assert.ok(diff.drivers.length > 0);
  assert.equal(diff.drivers[0].key, 'faturamentoLiquido');
});

test('buildFallbackPlaybook returns narrative without currency amounts', () => {
  const facts = {
    topMonths: [
      {
        label: 'Agosto/2026',
        faturamentoLiquido: 10000,
        pctUpsellRevenue: 12,
        pctReactivationRevenue: 8,
        pctHighTicket: 40,
        ticketMedio: 500,
        quantidadeVendas: 20,
        procedures: [{ procedureName: 'Toxina' }],
      },
    ],
    displayTopMonths: [{ label: 'Agosto/2026' }],
    contrastMonths: [
      {
        label: 'Janeiro/2026',
        faturamentoLiquido: 3000,
        pctUpsellRevenue: 2,
        pctReactivationRevenue: 1,
        pctHighTicket: 10,
        ticketMedio: 200,
        quantidadeVendas: 10,
      },
    ],
    topProceduresCombined: [{ procedureName: 'Toxina' }],
    diff: buildContrastDiff(
      [{ faturamentoLiquido: 10000, ticketMedio: 500, quantidadeVendas: 20, pctNewClients: 40, pctReturningClients: 60, pctUpsellRevenue: 12, pctReactivationRevenue: 8, pctHighTicket: 40, comissao: 500 }],
      [{ faturamentoLiquido: 3000, ticketMedio: 200, quantidadeVendas: 10, pctNewClients: 20, pctReturningClients: 80, pctUpsellRevenue: 2, pctReactivationRevenue: 1, pctHighTicket: 10, comissao: 400 }]
    ),
  };
  const playbook = buildFallbackPlaybook(facts);
  assert.ok(playbook.headline);
  assert.ok(playbook.proposedActions.length >= 2);
  assert.ok(playbook.replicableMethod.length >= 3);
  assert.equal(/R\$\s*\d/.test(playbook.winningPatternSummary), false);
  assert.equal(/\d+[.,]\d+%/.test(playbook.winningPatternSummary), false);
});

test('pickHighTicketAnchors ignores cheap high-volume procedures', () => {
  const procedures = [
    { procedureName: 'Design com henna', quantidade: 80, revenue: 2400 }, // ticket 30
    { procedureName: 'Design Personalizado', quantidade: 60, revenue: 3000 }, // ticket 50
    { procedureName: 'Preenchimento labial', quantidade: 12, revenue: 9600 }, // ticket 800
    { procedureName: 'Toxina botulínica', quantidade: 10, revenue: 9000 }, // ticket 900
    { procedureName: 'Bioestimulador', quantidade: 4, revenue: 6000 }, // ticket 1500
  ];
  const anchors = pickHighTicketAnchors(procedures, { limit: 3 });
  const names = anchors.map((p) => p.procedureName);
  assert.ok(names.includes('Bioestimulador'));
  assert.ok(names.includes('Toxina botulínica') || names.includes('Preenchimento labial'));
  assert.equal(names.includes('Design com henna'), false);
  assert.equal(names.includes('Design Personalizado'), false);
  assert.ok(anchors[0].ticketMedio >= anchors[anchors.length - 1].ticketMedio);
});

test('pickVolumeLeaders ranks by quantity not ticket', () => {
  const procedures = [
    { procedureName: 'Design com henna', quantidade: 80, revenue: 2400 },
    { procedureName: 'Preenchimento labial', quantidade: 12, revenue: 9600 },
  ];
  const volume = pickVolumeLeaders(procedures, { limit: 2 });
  assert.equal(volume[0].procedureName, 'Design com henna');
});

test('isCourseProcedure detects category and name', () => {
  assert.equal(isCourseProcedure({ category: 'cursos', procedureName: 'Toxina' }), true);
  assert.equal(isCourseProcedure({ procedureName: 'Curso de design de sobrancelhas' }), true);
  assert.equal(isCourseProcedure({ procedureName: 'Workshop de micropigmentação' }), true);
  assert.equal(isCourseProcedure({ procedureName: 'Preenchimento labial' }), false);
  assert.equal(isCourseProcedure({ category: 'estetica', procedureName: 'Toxina' }), false);
});

test('pickHighTicketAnchors excludes courses even with high ticket', () => {
  const procedures = [
    { procedureName: 'Curso avançado de toxina', quantidade: 5, revenue: 15000, category: 'cursos' },
    { procedureName: 'Preenchimento labial', quantidade: 12, revenue: 9600 },
    { procedureName: 'Design com henna', quantidade: 80, revenue: 2400 },
    { procedureName: 'Toxina botulínica', quantidade: 10, revenue: 9000 },
  ];
  const anchors = pickHighTicketAnchors(procedures, { limit: 3 });
  const names = anchors.map((p) => p.procedureName);
  assert.equal(names.some((n) => /curso/i.test(n)), false);
  assert.ok(names.includes('Preenchimento labial') || names.includes('Toxina botulínica'));
});

test('filterClientFacingProcedures drops cursos', () => {
  const list = filterClientFacingProcedures([
    { procedureName: 'Mentoria para profissionais', revenue: 5000 },
    { procedureName: 'Bioestimulador', revenue: 4000 },
  ]);
  assert.equal(list.length, 1);
  assert.equal(list[0].procedureName, 'Bioestimulador');
});

test('buildFallbackPlaybook procedure_push uses high-ticket not cheap volume', () => {
  const combined = [
    { procedureName: 'Design com henna', quantidade: 100, revenue: 3000, ticketMedio: 30 },
    { procedureName: 'Design Personalizado', quantidade: 70, revenue: 3500, ticketMedio: 50 },
    { procedureName: 'Preenchimento labial', quantidade: 15, revenue: 12000, ticketMedio: 800 },
    { procedureName: 'Toxina', quantidade: 12, revenue: 10800, ticketMedio: 900 },
  ];
  const facts = {
    topMonths: [
      {
        label: 'Agosto/2026',
        faturamentoLiquido: 20000,
        pctUpsellRevenue: 5,
        pctReactivationRevenue: 2,
        pctHighTicket: 45,
        ticketMedio: 600,
        quantidadeVendas: 40,
        procedures: combined,
      },
    ],
    displayTopMonths: [{ label: 'Agosto/2026' }],
    contrastMonths: [
      {
        label: 'Janeiro/2026',
        faturamentoLiquido: 5000,
        pctUpsellRevenue: 1,
        pctReactivationRevenue: 1,
        pctHighTicket: 10,
        ticketMedio: 200,
        quantidadeVendas: 20,
      },
    ],
    topProceduresCombined: combined,
    diff: buildContrastDiff(
      [{ faturamentoLiquido: 20000, ticketMedio: 600, quantidadeVendas: 40, pctNewClients: 30, pctReturningClients: 70, pctUpsellRevenue: 5, pctReactivationRevenue: 2, pctHighTicket: 45, comissao: 800 }],
      [{ faturamentoLiquido: 5000, ticketMedio: 200, quantidadeVendas: 20, pctNewClients: 20, pctReturningClients: 80, pctUpsellRevenue: 1, pctReactivationRevenue: 1, pctHighTicket: 10, comissao: 400 }]
    ),
  };
  const playbook = buildFallbackPlaybook(facts);
  const push = playbook.proposedActions.find((a) => a.type === 'procedure_push');
  assert.ok(push, 'should propose procedure_push when ticket pattern exists');
  const names = push.payload.procedureNames || [];
  assert.equal(names.includes('Design com henna'), false);
  assert.equal(names.includes('Design Personalizado'), false);
  assert.ok(names.some((n) => /Preenchimento|Toxina/i.test(n)));
});
