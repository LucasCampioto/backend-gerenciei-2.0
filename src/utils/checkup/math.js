function round2(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

function round1(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 10) / 10;
}

/** Percentual `part / whole` (0-100) com 1 casa; null quando `whole` é 0. */
function pct(part, whole) {
  const w = Number(whole);
  if (!w) return null;
  return round1((Number(part) / w) * 100);
}

/** Variação percentual; null sem base de comparação. */
function variation(current, previous) {
  const prev = Number(previous);
  if (!prev) return null;
  return round1(((Number(current) - prev) / Math.abs(prev)) * 100);
}

/** Diferença em pontos percentuais entre dois percentuais. */
function ppDiff(current, previous) {
  if (current == null || previous == null) return null;
  return round1(current - previous);
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function sum(values) {
  return values.reduce((acc, v) => acc + (Number(v) || 0), 0);
}

module.exports = { round2, round1, pct, variation, ppDiff, clamp, sum };
