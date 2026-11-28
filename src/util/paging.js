/** Parse a query/body number into a safe integer in [min, max]; anything unusable becomes the fallback. */
export function clampInt(value, { min = 1, max = 100, fallback = 20 } = {}) {
  const n = Number.parseInt(Array.isArray(value) ? value[0] : value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
