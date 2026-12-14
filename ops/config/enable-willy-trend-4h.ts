#!/usr/bin/env node
/**
 * Decision 365: Pulse Trend Radar and StealthTrail SuperTrend ML Pro on paper at 4h, and a watch-only tracker for both on
 * the account's other timeframes.
 *
 * Account: each scanner trades exactly the seven tested markets at 4h (`pairs`), with reader 4, the reading decision 363
 * measured. Every other field of the scanner's entry is kept. Paper execution only.
 * Tracker "Willy trend pair, every timeframe": the same scanners and markets at 5m, 15m and 1h. Tracked cells are shadow
 * traded for the operator to watch; the incubator never judges them and the account never copies them (decision 150).
 *
 *   node ops/config/enable-willy-trend-4h.ts            dry run: prints what would change, writes nothing
 *   node ops/config/enable-willy-trend-4h.ts --apply    stop the bot first; backs up config.json, then writes both
 *
 * VNEDGE_CONFIG and VNEDGE_DB override the paths (default data/config.json and data/vnedge.db).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigStore, validateConfig } from '../../server/src/config.ts';
import { Db } from '../../server/src/db.ts';
import { IncubatorStore } from '../../server/src/incubator/store.ts';
import { listTrackers, saveTracker } from '../../server/src/incubator/tracker.ts';

export const SCANNERS = ['pulse-trend-radar', 'stealthtrail-supertrend-ml-pro'];
export const MARKETS = ['BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'DOGEUSD', 'ADAUSD', 'BNBUSD'];
export const ACCOUNT_TF = '4h';
export const WATCH_TFS = ['5m', '15m', '1h'];
export const TRACKER = { id: 'willy-trend-watch', name: 'Willy trend pair, every timeframe', scanners: SCANNERS, symbols: MARKETS, tfs: WATCH_TFS };

export function planConfig(raw: any) {
  const next = structuredClone(raw);
  for (const id of SCANNERS) {
    const sc = next.scanners?.[id] ?? {};
    next.scanners[id] = { ...sc, enabled: true, reader: 4, symbols: MARKETS, timeframes: [ACCOUNT_TF],
      pairs: MARKETS.map(symbol => ({ symbol, tf: ACCOUNT_TF })) };
  }
  return next;
}

export function enableWillyTrend(o: { configFile: string; dbFile: string; apply?: boolean }) {
  const before = fs.readFileSync(o.configFile, 'utf8');
  const raw = JSON.parse(before);
  const cfg = new ConfigStore(o.configFile).get();
  if (cfg.execution.mode !== 'paper' || cfg.execution.allowProduction !== false)
    throw new Error('paper mode only: execution must be paper with allowProduction false');
  const missingTfs = [ACCOUNT_TF, ...WATCH_TFS].filter(tf => !cfg.timeframes.includes(tf));
  if (missingTfs.length) throw new Error(`the bot does not scan ${missingTfs.join(', ')}; nothing written`);
  const next = planConfig(raw);
  const errors = validateConfig({ ...cfg, scanners: { ...cfg.scanners, ...Object.fromEntries(SCANNERS.map(id => [id, next.scanners[id]])) } });
  if (errors.length) throw new Error('configuration validation failed: ' + errors.join('; '));
  const changes = SCANNERS.map(id => ({ id, before: raw.scanners?.[id] ?? null, after: next.scanners[id] }));
  const configChanged = JSON.stringify(raw) !== JSON.stringify(next);
  const existing = fs.existsSync(o.dbFile) ? (() => { const db = new Db(o.dbFile); try { return listTrackers(db).find(t => t.id === TRACKER.id) ?? null; } finally { db.db.close(); } })() : null;
  const result: Record<string, unknown> = { dryRun: !o.apply, configChanged, changes, tracker: TRACKER, trackerExists: Boolean(existing) };
  if (!o.apply) return result;
  if (!fs.existsSync(o.dbFile)) throw new Error(`no database at ${o.dbFile}; nothing written`);
  if (configChanged) {
    if (fs.readFileSync(o.configFile, 'utf8') !== before) throw new Error('configuration changed during the run; nothing written');
    const backup = `${o.configFile}.before-willy-trend-${Date.now()}`;
    fs.writeFileSync(backup, before, { mode: 0o600, flag: 'wx' });
    const tmp = `${o.configFile}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: fs.statSync(o.configFile).mode & 0o777, flag: 'wx' });
      fs.renameSync(tmp, o.configFile);
    } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
    result.backup = backup;
  }
  const db = new Db(o.dbFile);
  try { result.trackerSaved = saveTracker(db, new IncubatorStore(db), TRACKER); } finally { db.db.close(); }
  return { ...result, dryRun: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const out = enableWillyTrend({
    configFile: process.env.VNEDGE_CONFIG ?? path.join(root, 'data', 'config.json'),
    dbFile: process.env.VNEDGE_DB ?? path.join(root, 'data', 'vnedge.db'),
    apply: process.argv.includes('--apply'),
  });
  console.log(JSON.stringify(out, null, 2));
  if (out.dryRun) console.log('\ndry run: nothing was written. Stop the bot, then add --apply.');
}
