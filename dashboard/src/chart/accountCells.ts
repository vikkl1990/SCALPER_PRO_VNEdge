import { scannerPairs, type AllocatableScanner } from '../../../shared/scannerAllocation'

/** The account's scanners, by the same cell rule the scanner engine uses. The chart overlays these
 * by default, so the scripts it draws are the ones whose signals the bot acts on. */
export interface AccountScanner {
  id: string
  name: string
}

export function accountScannersOn(
  scanners: readonly AccountScanner[],
  config: { scanners?: Record<string, AllocatableScanner>; timeframes?: readonly string[] } | undefined,
  symbol: string,
  frames: readonly string[],
): AccountScanner[] {
  if (!config || !symbol) return []
  return scanners.filter((s) =>
    scannerPairs(config.scanners?.[s.id], config.timeframes ?? []).some(
      (p) => p.symbol === symbol && frames.includes(p.tf),
    ),
  )
}

/** Every timeframe the account scans this market on, with the scanners on each, shortest first. */
export function accountFramesFor(
  scanners: readonly AccountScanner[],
  config: { scanners?: Record<string, AllocatableScanner>; timeframes?: readonly string[] } | undefined,
  symbol: string,
  order: readonly string[],
): Array<{ tf: string; names: string[] }> {
  if (!config || !symbol) return []
  const byTf = new Map<string, string[]>()
  for (const s of scanners)
    for (const p of scannerPairs(config.scanners?.[s.id], config.timeframes ?? []))
      if (p.symbol === symbol) byTf.set(p.tf, [...(byTf.get(p.tf) ?? []), s.name])
  const rank = (tf: string) => (order.indexOf(tf) < 0 ? order.length : order.indexOf(tf))
  return [...byTf.entries()]
    .map(([tf, names]) => ({ tf, names: [...new Set(names)] }))
    .sort((a, b) => rank(a.tf) - rank(b.tf))
}
