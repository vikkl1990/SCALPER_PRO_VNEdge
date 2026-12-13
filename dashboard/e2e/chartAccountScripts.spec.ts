import { test, expect, fixtures, scanners } from './fixtures'

// Decision 366: the chart overlays the scripts the account runs on the shown cell, says where the
// account scans when it is nowhere on this cell, and shows the latest account signals elsewhere.
const T = Date.UTC(2026, 10, 12),
  H4 = 4 * 3_600_000
const bars = Array.from({ length: 120 }, (_, i) => ({
  time: T + i * H4,
  open: 100 + i * 0.1,
  high: 102 + i * 0.1,
  low: 99 + i * 0.1,
  close: 101 + i * 0.1,
  volume: 1000,
}))

test('the chart follows the account scanners and points to where they signal', async ({
  page,
  faults,
  writes,
}) => {
  void faults
  const base = fixtures['/config'] as Record<string, unknown>
  await page.route('**/api/config', (r) =>
    r.fulfill({
      json: {
        ...base,
        timeframes: ['5m', '15m', '1h', '4h'],
        scanners: {
          'scanner-0': {
            enabled: true,
            symbols: ['ETHUSD'],
            timeframes: ['4h'],
            pairs: [{ symbol: 'ETHUSD', tf: '4h' }],
          },
          'scanner-1': { enabled: true, symbols: ['ETHUSD'], timeframes: ['5m'] },
          'scanner-2': { enabled: true, symbols: ['ETHUSD'], timeframes: ['15m'], pairs: [] },
          ...Object.fromEntries(
            [3, 4, 5, 6, 7, 8, 9].map((i) => [
              `scanner-${i}`,
              { enabled: true, pairs: [{ symbol: 'ETHUSD', tf: '1h' }] },
            ]),
          ),
        },
      },
    }),
  )
  await page.route('**/api/scanners?view=lite', (r) => r.fulfill({ json: scanners.slice(0, 10) }))
  await page.route('**/api/scanners/*/source', (r) =>
    r.fulfill({
      json: {
        id: 'scanner-0',
        name: 'Plot',
        inputs: {},
        timezone: 'UTC',
        sourceHash: 'plot',
        patched: '//@version=5\nindicator("Plot", overlay=true)\nplot(close, "Close")',
      },
    }),
  )
  await page.route('**/api/candles?**', (r) => r.fulfill({ json: bars }))

  // 15m: scanner-2 has an explicit empty pair list, so nothing runs here
  await page.goto('/chart?symbol=ETHUSD&tf=15m')
  const note = page.getByRole('note').filter({ hasText: 'No account scanner runs on ETHUSD 15m' })
  await expect(note).toBeVisible()
  await expect(note.getByTestId('account-frames')).toHaveText(
    'The bot only signals on the cells its scanners run on. On ETHUSD: 5m (Scanner 001); 1h (Scanner 003, Scanner 004, Scanner 005, Scanner 006, Scanner 007, Scanner 008, Scanner 009); 4h (Scanner 000).',
  )
  const overlay = page.getByRole('group', { name: 'Overlay scripts' })
  await expect(overlay.locator('[aria-pressed="true"]')).toHaveCount(0)

  // one click to the account's cell overlays its script without a pick
  await note.getByRole('button', { name: 'Show 4h' }).click()
  await expect(note).toHaveCount(0)
  await expect(overlay.getByRole('button', { name: 'Scanner 000' })).toHaveAttribute('aria-pressed', 'true')
  await expect(overlay.locator('[aria-pressed="true"]')).toHaveCount(1)
  await expect(page.getByTestId('overlay-follows-account')).toHaveText('the account’s scanners on this chart')

  // no recorded decision on ETHUSD 4h: the latest account signals on every market are shown instead
  await expect(page.getByText('No signals for this symbol.')).toBeVisible()
  await expect(page.getByTestId('signals-elsewhere')).toContainText('Latest account signals on all markets')

  // an explicit pick is kept, and "Account scripts" goes back to following the account
  await overlay.getByRole('button', { name: 'Scanner 001' }).click()
  await expect(overlay.locator('[aria-pressed="true"]')).toHaveCount(2)
  await page.getByRole('button', { name: 'Account scripts' }).click()
  await expect(overlay.locator('[aria-pressed="true"]')).toHaveCount(1)
  // seven scanners on one cell: nothing is drawn until a pick, and the chart says why
  await page.getByLabel('Timeframe', { exact: true }).selectOption('1h')
  await expect(page.getByTestId('overlay-follows-account')).toHaveText(
    '7 account scanners run here; pick the ones to draw',
  )
  await expect(overlay.locator('[aria-pressed="true"]')).toHaveCount(0)
  expect(writes).toEqual([])
})
