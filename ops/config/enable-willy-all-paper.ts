#!/usr/bin/env node
/**
 * Decision 367: every WillyAlgoTrader trade-signal scanner on the paper account at 4h, on the seven markets decision 363
 * tested. Asked for by the operator ("no paper shadow all goes to paper"), against decision 363's result: only Pulse
 * Trend Radar and StealthTrail ML Pro passed; the others are a forward test on paper, not an edge.
 *
 * The 35 are decision 363's 36 trade-setup and signal-only scripts less Wyckoff Range Engine (quarantined for memory).
 * Each gets enabled, reader 4, the seven markets at 4h as explicit pairs; every other field is kept. Paper only.
 * No tracker and no shadow book: the account takes the signals, under its own caps and cost rules.
 *
 *   node ops/config/enable-willy-all-paper.ts            dry run: prints what would change, writes nothing
 *   node ops/config/enable-willy-all-paper.ts --apply    stop the bot first; backs up config.json, then writes it
 *
 * VNEDGE_CONFIG overrides the path (default data/config.json).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigStore, validateConfig } from '../../server/src/config.ts';
import { scannerPairs } from '../../server/src/scanners/allocation.ts';
import { MARKETS, ACCOUNT_TF } from './enable-willy-trend-4h.ts';

export const WILLY_SCANNERS = [
  'htf-sweep-cisd-market',
  'ict-structure-engine',
  'reaction-level-matrix',
  'structure-anchored-vwap',
  'structure-anchored-vwap-pivots',
  'structure-anchored-vwap-upstream-2-0',
  'amd-po3-with-live-edge-stats',
  'strat-trap-vwap-engine',
  'reactive-trail-system',
  'liquidity-trail-matrix',
  'liquidity-trail-matrix-atr-maker',
  'mirage-liquidity-sweep-pro',
  'mirage-liquidity-sweep-pro-upstream-2-0',
  'meridian-flow',
  'synapse-trail-pro',
  'volume-weighted-s-r-zones',
  'liquidity-pools-pro',
  'adaptive-fibonacci-trailing-system',
  'self-aware-trend-system',
  'abcd-harmonic-projection',
  'pulse-trend-radar',
  'breakout-pattern-setup',
  'fibonacci-structure-engine',
  'stealthtrail-supertrend-ml-pro',
  'adaptive-ichimoku-nexus',
  'precision-sniper',
  'precision-sniper-upstream-6-0',
  'smart-breakout-targets',
  'stealthtrail-supertrend',
  'adaptive-momentum-classifier',
  'smarttrend-pro',
  'adaptive-squeeze-momentum-pro',
  'squeeze-breakout-pro',
  'adaptive-volatility-trend',
  'phantom-trend-cloud',
];

export function planConfig(raw: any) {
  const next = structuredClone(raw);
  for (const id of WILLY_SCANNERS) {
    const sc = next.scanners?.[id] ?? {};
    next.scanners[id] = { ...sc, enabled: true, reader: 4, symbols: MARKETS, timeframes: [ACCOUNT_TF],
      pairs: MARKETS.map(symbol => ({ symbol, tf: ACCOUNT_TF })) };
  }
  return next;
}

export function enableWillyAll(o: { configFile: string; root: string; apply?: boolean }) {
  const before = fs.readFileSync(o.configFile, 'utf8');
  const raw = JSON.parse(before);
  const cfg = new ConfigStore(o.configFile).get();
  if (cfg.execution.mode !== 'paper' || cfg.execution.allowProduction !== false)
    throw new Error('paper mode only: execution must be paper with allowProduction false');
  if (!cfg.timeframes.includes(ACCOUNT_TF)) throw new Error(`the bot does not scan ${ACCOUNT_TF}; nothing written`);
  const manifest: Array<{ id: string; status: string }> = JSON.parse(fs.readFileSync(path.join(o.root, 'scripts', 'manifest.json'), 'utf8'));
  const variants: Array<{ id: string; base: string }> = JSON.parse(fs.readFileSync(path.join(o.root, 'scripts', 'variants.json'), 'utf8'));
  const runnable = (id: string) => manifest.find(s => s.id === id)?.status === 'ok';
  const missing = WILLY_SCANNERS.filter(id => !runnable(id) && !runnable(variants.find(v => v.id === id)?.base ?? ''));
  if (missing.length) throw new Error(`not runnable in this checkout: ${missing.join(', ')}; pull first, nothing written`);
  const next = planConfig(raw);
  const errors = validateConfig({ ...cfg, scanners: { ...cfg.scanners, ...Object.fromEntries(WILLY_SCANNERS.map(id => [id, next.scanners[id]])) } });
  if (errors.length) throw new Error('configuration validation failed: ' + errors.join('; '));
  const cells = (scanners: Record<string, any>) => Object.values(scanners).filter((v: any) => v?.enabled && !v.hidden)
    .reduce((n: number, v: any) => n + scannerPairs(v, cfg.timeframes).length, 0);
  const turnedOn = WILLY_SCANNERS.filter(id => !raw.scanners?.[id]?.enabled);
  const result: Record<string, unknown> = {
    dryRun: !o.apply, scanners: WILLY_SCANNERS.length, turnedOn, markets: MARKETS, tf: ACCOUNT_TF,
    accountCells: { before: cells({ ...cfg.scanners }), after: cells({ ...cfg.scanners, ...next.scanners }) },
    positionCaps: { total: cfg.risk?.maxPositionsTotal, perSymbol: cfg.risk?.maxPositionsPerSymbol },
    configChanged: JSON.stringify(raw) !== JSON.stringify(next),
  };
  if (!o.apply || !result.configChanged) return { ...result, dryRun: !o.apply };
  if (fs.readFileSync(o.configFile, 'utf8') !== before) throw new Error('configuration changed during the run; nothing written');
  const backup = `${o.configFile}.before-willy-all-${Date.now()}`;
  fs.writeFileSync(backup, before, { mode: 0o600, flag: 'wx' });
  const tmp = `${o.configFile}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: fs.statSync(o.configFile).mode & 0o777, flag: 'wx' });
    fs.renameSync(tmp, o.configFile);
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  return { ...result, backup };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const out = enableWillyAll({ configFile: process.env.VNEDGE_CONFIG ?? path.join(root, 'data', 'config.json'), root, apply: process.argv.includes('--apply') });
  console.log(JSON.stringify(out, null, 2));
  if (out.dryRun) console.log('\ndry run: nothing was written. Stop the bot, then add --apply.');
}
