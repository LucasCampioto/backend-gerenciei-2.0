/**
 * Períodos do Check-up: mês, trimestre, semestre e ano, sempre no fuso de
 * São Paulo (UTC-3 fixo; o Brasil não tem horário de verão desde 2019).
 *
 * Chaves: `M:2026-11`, `Q:2026-Q4`, `S:2026-S2`, `Y:2026`.
 */

const SP_OFFSET_HOURS = 3;
const SP_OFFSET_MS = SP_OFFSET_HOURS * 60 * 60 * 1000;

const PERIOD_TYPES = Object.freeze(['M', 'Q', 'S', 'Y']);
const MONTHS_PER_TYPE = Object.freeze({ M: 1, Q: 3, S: 6, Y: 12 });

const MONTH_LABELS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const KEY_PATTERNS = {
  M: /^M:(\d{4})-(\d{2})$/,
  Q: /^Q:(\d{4})-Q([1-4])$/,
  S: /^S:(\d{4})-S([12])$/,
  Y: /^Y:(\d{4})$/,
};

/** Instante UTC em que começa o mês (1-12) em São Paulo. */
function spMonthStart(year, month) {
  return new Date(Date.UTC(year, month - 1, 1, SP_OFFSET_HOURS, 0, 0, 0));
}

/** `YYYY-MM` do instante no fuso de São Paulo. */
function spMonthKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  const shifted = new Date(date.getTime() - SP_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** `YYYY-MM-DD` do instante no fuso de São Paulo. */
function spDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  return new Date(date.getTime() - SP_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * @param {string} key
 * @returns {{ type: 'M'|'Q'|'S'|'Y', year: number, index: number } | null}
 *   index: mês (1-12), trimestre (1-4), semestre (1-2) ou 1 para ano.
 */
function parsePeriodKey(key) {
  const raw = String(key || '').trim().toUpperCase();
  const type = raw.charAt(0);
  const pattern = KEY_PATTERNS[type];
  if (!pattern) return null;
  const match = raw.match(pattern);
  if (!match) return null;
  const year = Number(match[1]);
  if (year < 2000 || year > 2100) return null;
  const index = type === 'Y' ? 1 : Number(match[2]);
  if (type === 'M' && (index < 1 || index > 12)) return null;
  return { type, year, index };
}

function formatPeriodKey({ type, year, index }) {
  if (type === 'M') return `M:${year}-${String(index).padStart(2, '0')}`;
  if (type === 'Q') return `Q:${year}-Q${index}`;
  if (type === 'S') return `S:${year}-S${index}`;
  return `Y:${year}`;
}

function firstMonthOf({ type, index }) {
  if (type === 'M') return index;
  return (index - 1) * MONTHS_PER_TYPE[type] + 1;
}

function periodLabel({ type, year, index }) {
  if (type === 'M') return `${MONTH_LABELS[index - 1]} ${year}`;
  if (type === 'Q') return `${index}º trimestre ${year}`;
  if (type === 'S') return `${index}º semestre ${year}`;
  return String(year);
}

/** Soma `delta` períodos do mesmo tipo (negativo volta no tempo). */
function shiftPeriod(parsed, delta) {
  const perYear = 12 / MONTHS_PER_TYPE[parsed.type];
  const absolute = parsed.year * perYear + (parsed.index - 1) + delta;
  return {
    type: parsed.type,
    year: Math.floor(absolute / perYear),
    index: (((absolute % perYear) + perYear) % perYear) + 1,
  };
}

/**
 * @param {string} key
 * @returns {{
 *   key: string, type: string, year: number, index: number, label: string,
 *   start: Date, end: Date, months: string[]
 * }}
 */
function periodRange(key) {
  const parsed = typeof key === 'string' ? parsePeriodKey(key) : key;
  if (!parsed) throw new Error(`Período inválido: ${key}`);
  const firstMonth = firstMonthOf(parsed);
  const monthCount = MONTHS_PER_TYPE[parsed.type];
  const months = [];
  for (let i = 0; i < monthCount; i += 1) {
    const m = firstMonth + i;
    months.push(`${parsed.year}-${String(m).padStart(2, '0')}`);
  }
  const start = spMonthStart(parsed.year, firstMonth);
  const nextFirst = firstMonth + monthCount;
  const nextStart = nextFirst > 12
    ? spMonthStart(parsed.year + 1, nextFirst - 12)
    : spMonthStart(parsed.year, nextFirst);
  return {
    key: formatPeriodKey(parsed),
    type: parsed.type,
    year: parsed.year,
    index: parsed.index,
    label: periodLabel(parsed),
    start,
    end: new Date(nextStart.getTime() - 1),
    months,
  };
}

function previousPeriodKey(key) {
  const parsed = parsePeriodKey(key);
  if (!parsed) throw new Error(`Período inválido: ${key}`);
  return formatPeriodKey(shiftPeriod(parsed, -1));
}

function nextPeriodKey(key) {
  const parsed = parsePeriodKey(key);
  if (!parsed) throw new Error(`Período inválido: ${key}`);
  return formatPeriodKey(shiftPeriod(parsed, 1));
}

function sameLastYearKey(key) {
  const parsed = parsePeriodKey(key);
  if (!parsed) throw new Error(`Período inválido: ${key}`);
  return formatPeriodKey({ ...parsed, year: parsed.year - 1 });
}

/** Período do tipo dado que contém `now`. */
function currentPeriodKey(type, now = new Date()) {
  if (!PERIOD_TYPES.includes(type)) throw new Error(`Tipo de período inválido: ${type}`);
  const [year, month] = spMonthKey(now).split('-').map(Number);
  const size = MONTHS_PER_TYPE[type];
  const index = type === 'M' ? month : Math.floor((month - 1) / size) + 1;
  return formatPeriodKey({ type, year, index });
}

function isFuturePeriod(key, now = new Date()) {
  return periodRange(key).start.getTime() > now.getTime();
}

function isPartialPeriod(key, now = new Date()) {
  const range = periodRange(key);
  return range.start.getTime() <= now.getTime() && now.getTime() <= range.end.getTime();
}

/**
 * Janela efetiva do período e de suas comparações.
 * Se o período está em andamento, corta em `now` e corta as comparações na
 * mesma fração decorrida (ex.: 10 dias de dezembro vs 10 dias de novembro).
 */
function comparisonWindows(key, now = new Date()) {
  const current = periodRange(key);
  const previous = periodRange(previousPeriodKey(key));
  const lastYear = periodRange(sameLastYearKey(key));
  const partial = isPartialPeriod(key, now);

  const cut = (range, ratio) => {
    if (ratio >= 1) return { start: range.start, end: range.end };
    const span = range.end.getTime() - range.start.getTime();
    return { start: range.start, end: new Date(range.start.getTime() + Math.floor(span * ratio)) };
  };

  const elapsedRatio = partial
    ? (now.getTime() - current.start.getTime()) / (current.end.getTime() - current.start.getTime())
    : 1;

  return {
    partial,
    elapsedRatio,
    current: { ...current, start: current.start, end: partial ? new Date(now.getTime()) : current.end },
    previous: { ...previous, ...cut(previous, elapsedRatio) },
    lastYear: { ...lastYear, ...cut(lastYear, elapsedRatio) },
  };
}

module.exports = {
  PERIOD_TYPES,
  MONTHS_PER_TYPE,
  MONTH_LABELS,
  SP_OFFSET_MS,
  spMonthStart,
  spMonthKey,
  spDateKey,
  parsePeriodKey,
  formatPeriodKey,
  periodRange,
  previousPeriodKey,
  nextPeriodKey,
  sameLastYearKey,
  currentPeriodKey,
  isFuturePeriod,
  isPartialPeriod,
  comparisonWindows,
};
