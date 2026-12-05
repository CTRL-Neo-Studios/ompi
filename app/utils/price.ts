/** A per-million-token price for display: catalogue prices are computed and carry float noise
 *  (0.0499999999999999996), so show three significant digits, without trailing zeros. */
export function formatPrice(usd: number): string {
  if (!Number.isFinite(usd)) return '?'
  return `$${Number(usd.toPrecision(3))}`
}
