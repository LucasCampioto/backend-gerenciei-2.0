const { occurrenceKeys, isRecurring } = require('../expenseRecurrence');
const { spDateKey, spMonthKey } = require('../checkupPeriod');
const { expenseCostType } = require('../../constants/expenseCategories');
const { round2 } = require('./math');

/**
 * Lançamentos de um gasto dentro da janela [start, end] (instantes).
 * - único: data de criação, mês no fuso de SP;
 * - recorrente: cada vencimento mensal (mesma regra da tela de Gastos).
 * @returns {{ month: string, value: number }[]}
 */
function expenseEntriesInWindow(expense, start, end) {
  const value = Number(expense?.value) || 0;
  if (!value) return [];

  if (isRecurring(expense)) {
    const endValue = expense.recurrence === 'always' ? null : expense.recurrenceEnd;
    return occurrenceKeys(expense.recurrenceStart, endValue, spDateKey(start), spDateKey(end))
      .map((key) => ({ month: key.slice(0, 7), value }));
  }

  const created = expense?.createdAt ? new Date(expense.createdAt) : null;
  if (!created || Number.isNaN(created.getTime())) return [];
  if (created < start || created > end) return [];
  return [{ month: spMonthKey(created), value }];
}

/**
 * Totais de gastos na janela: geral, por categoria, por mês, por tipo de custo.
 */
function summarizeExpenses(expenses, start, end) {
  const byCategory = {};
  const byMonth = {};
  const byMonthCategory = {};
  let total = 0;
  let fixo = 0;
  let variavel = 0;

  for (const expense of expenses || []) {
    const category = String(expense.category || 'Outros').trim() || 'Outros';
    const costType = expenseCostType(category);
    for (const entry of expenseEntriesInWindow(expense, start, end)) {
      total += entry.value;
      if (costType === 'variavel') variavel += entry.value;
      else fixo += entry.value;
      byCategory[category] = (byCategory[category] || 0) + entry.value;
      byMonth[entry.month] = (byMonth[entry.month] || 0) + entry.value;
      byMonthCategory[entry.month] = byMonthCategory[entry.month] || {};
      byMonthCategory[entry.month][category] = (byMonthCategory[entry.month][category] || 0) + entry.value;
    }
  }

  const roundMap = (map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, round2(v)]));

  return {
    total: round2(total),
    fixo: round2(fixo),
    variavel: round2(variavel),
    byCategory: roundMap(byCategory),
    byMonth: roundMap(byMonth),
    byMonthCategory: Object.fromEntries(
      Object.entries(byMonthCategory).map(([m, cats]) => [m, roundMap(cats)])
    ),
  };
}

module.exports = { expenseEntriesInWindow, summarizeExpenses };
