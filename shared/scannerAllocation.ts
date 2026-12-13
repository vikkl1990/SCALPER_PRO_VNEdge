/** The (market, timeframe) cells one scanner runs on: its explicit pairs (decision 70), else its own
 * symbols × its timeframes (or the configured fallback). An explicit empty pair list means no
 * allocation. Shared so the dashboard's chart overlays exactly the cells the scanner engine scans. */
export interface AllocatableScanner {
  symbols?: readonly string[] | null;
  timeframes?: readonly string[] | null;
  pairs?: ReadonlyArray<{ symbol: string; tf: string }> | null;
}
export function scannerPairs(
  scanner: AllocatableScanner | undefined,
  fallbackTimeframes: readonly string[],
): Array<{ symbol: string; tf: string }> {
  if (!scanner) return [];
  const pairs = Array.isArray(scanner.pairs)
    ? scanner.pairs
    : (scanner.symbols ?? []).flatMap((symbol) =>
        (scanner.timeframes ?? fallbackTimeframes).map((tf) => ({
          symbol,
          tf,
        })),
      );
  return [
    ...new Map(
      pairs.map(({ symbol, tf }) => [
        JSON.stringify([symbol, tf]),
        { symbol, tf },
      ]),
    ).values(),
  ];
}
