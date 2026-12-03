const mongoose = require('mongoose');
const Expense = require('../models/Expense');

const RECURRING = ['until', 'always'];

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function dateKey(value) {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.slice(0, 10);
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Datas de vencimento mensal (mesmo dia da data inicial, no último dia
 * do mês quando o dia não existe). Inclui o próprio dia inicial.
 * `endKey` null = sem data final.
 */
function occurrenceKeys(startValue, endValue, rangeStart, rangeEnd) {
  const startKey = dateKey(startValue);
  const endKey = endValue ? dateKey(endValue) : null;
  const rangeStartKey = dateKey(rangeStart);
  const rangeEndKey = dateKey(rangeEnd);
  if (!startKey || !rangeStartKey || !rangeEndKey || rangeStartKey > rangeEndKey) return [];

  const [startYear, startMonth, startDay] = startKey.split('-').map(Number);
  let year = startYear;
  let month = startMonth;
  const keys = [];

  for (let i = 0; i < 600; i += 1) {
    const day = Math.min(startDay, lastDayOfMonth(year, month));
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (endKey && key > endKey) break;
    if (key > rangeEndKey && key >= startKey) break;
    if (key >= startKey && key >= rangeStartKey && key <= rangeEndKey) keys.push(key);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  return keys;
}

function countOccurrences(startValue, endValue, rangeStart, rangeEnd) {
  return occurrenceKeys(startValue, endValue, rangeStart, rangeEnd).length;
}

function isRecurring(expense) {
  return RECURRING.includes(expense?.recurrence);
}

function userObjectId(userId) {
  if (userId instanceof mongoose.Types.ObjectId) return userId;
  return new mongoose.Types.ObjectId(userId);
}

function findRecurring(userId) {
  return Expense.find({
    userId: userObjectId(userId),
    recurrence: { $in: RECURRING },
  })
    .select('value recurrence recurrenceStart recurrenceEnd')
    .lean();
}

function recurringEnd(expense) {
  return expense.recurrence === 'always' ? null : expense.recurrenceEnd;
}

async function sumExpensesInPeriod(userId, start, end) {
  const id = userObjectId(userId);
  const [once, recurring] = await Promise.all([
    Expense.aggregate([
      {
        $match: {
          userId: id,
          recurrence: { $nin: RECURRING },
          createdAt: { $gte: start, $lte: end },
        },
      },
      { $group: { _id: null, total: { $sum: '$value' } } },
    ]),
    findRecurring(id),
  ]);

  let total = once[0]?.total || 0;
  for (const expense of recurring) {
    total += Number(expense.value || 0) * countOccurrences(
      expense.recurrenceStart,
      recurringEnd(expense),
      start,
      end
    );
  }
  return round2(total);
}

async function monthlyExpenseTotals(userId, start, end) {
  const id = userObjectId(userId);
  const [onceRows, recurring] = await Promise.all([
    Expense.aggregate([
      {
        $match: {
          userId: id,
          recurrence: { $nin: RECURRING },
          createdAt: { $gte: start, $lte: end },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'America/Sao_Paulo' },
          },
          gastos: { $sum: '$value' },
        },
      },
    ]),
    findRecurring(id),
  ]);

  const totals = new Map(onceRows.map((row) => [row._id, row.gastos || 0]));
  for (const expense of recurring) {
    const months = new Set(
      occurrenceKeys(expense.recurrenceStart, recurringEnd(expense), start, end).map((key) => key.slice(0, 7))
    );
    for (const month of months) {
      totals.set(month, (totals.get(month) || 0) + Number(expense.value || 0));
    }
  }

  return [...totals.entries()].map(([_id, gastos]) => ({ _id, gastos: round2(gastos) }));
}

async function annualRecurringTotals(userId, maxYear) {
  const recurring = await findRecurring(userId);
  const totals = {};
  const rangeStart = new Date('2000-01-01T00:00:00.000Z');
  const rangeEnd = new Date(`${maxYear}-12-31T23:59:59.999Z`);
  for (const expense of recurring) {
    const years = new Set(
      occurrenceKeys(expense.recurrenceStart, recurringEnd(expense), rangeStart, rangeEnd)
        .map((key) => Number(key.slice(0, 4)))
    );
    for (const year of years) {
      if (year > maxYear) continue;
      const inYear = countOccurrences(
        expense.recurrenceStart,
        recurringEnd(expense),
        new Date(`${year}-01-01T00:00:00.000Z`),
        new Date(`${year}-12-31T23:59:59.999Z`)
      );
      totals[year] = (totals[year] || 0) + Number(expense.value || 0) * inYear;
    }
  }
  return totals;
}

module.exports = {
  dateKey,
  occurrenceKeys,
  countOccurrences,
  isRecurring,
  sumExpensesInPeriod,
  monthlyExpenseTotals,
  annualRecurringTotals,
  RECURRING,
};
