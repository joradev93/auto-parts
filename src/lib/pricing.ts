/**
 * Customer price for a dealer price with the dealer's markup percent,
 * rounded up to the next 10 AMD (never below the dealer price).
 *
 * Integer math only: 800 * 1.05 is 840.0000000000001 in floating point and
 * would round up to 850. The markup is converted to basis points first.
 */
export function customerPriceAmd(dealerPriceAmd: number, markupPercent: number): number {
  const basisPoints = Math.round(markupPercent * 100);
  return Math.ceil((dealerPriceAmd * (10_000 + basisPoints)) / 100_000) * 10;
}
