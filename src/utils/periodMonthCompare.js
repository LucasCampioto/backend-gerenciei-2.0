const ALLOWED_DAYS = new Set([5, 10, 15, 30]);
const CLINIC_TZ_OFFSET = '-03:00';

const MONTH_LABELS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Primeiros N dias do mês no fuso da clínica (Brasília).
 * Se N > dias do mês, usa o último dia.
 */
function buildFirstNDaysRange(year, month, days) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(days);

  if (!Number.isInteger(y) || y < 2000 || y > 2100) {
    const err = new Error('Ano inválido');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    const err = new Error('Mês inválido');
    err.statusCode = 400;
    throw err;
  }
  if (!ALLOWED_DAYS.has(d)) {
    const err = new Error('Dias deve ser 5, 10, 15 ou 30');
    err.statusCode = 400;
    throw err;
  }

  const lastDay = lastDayOfMonth(y, m);
  const endDay = Math.min(d, lastDay);
  const ym = `${y}-${pad2(m)}`;
  const start = new Date(`${ym}-01T00:00:00.000${CLINIC_TZ_OFFSET}`);
  const end = new Date(`${ym}-${pad2(endDay)}T23:59:59.999${CLINIC_TZ_OFFSET}`);

  return {
    year: y,
    month: m,
    days: d,
    endDay,
    start,
    end,
    label: `${MONTH_LABELS[m - 1]}/${y}`,
    rangeLabel: `01–${pad2(endDay)}/${pad2(m)}/${y}`,
  };
}

function assertDistinctMonths(periodA, periodB) {
  if (periodA.year === periodB.year && periodA.month === periodB.month) {
    const err = new Error('Escolha dois meses distintos para comparar');
    err.statusCode = 400;
    throw err;
  }
}

/** Delta principal − referência (B − A): absolute + percent (percent vs referência). */
function buildDelta(valueB, valueA) {
  const absolute = round2(Number(valueB || 0) - Number(valueA || 0));
  let percent = 0;
  if (valueA === 0) {
    percent = valueB > 0 ? 100 : 0;
  } else {
    percent = round2(((valueB - valueA) / valueA) * 100);
  }
  return { absolute, percent };
}

module.exports = {
  ALLOWED_DAYS,
  MONTH_LABELS,
  CLINIC_TZ_OFFSET,
  round2,
  lastDayOfMonth,
  buildFirstNDaysRange,
  assertDistinctMonths,
  buildDelta,
};
