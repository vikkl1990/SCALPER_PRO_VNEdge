import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DEFAULT_CONFIG} from '../src/config.ts';
import {enableWillyAll,WILLY_SCANNERS} from '../../ops/config/enable-willy-all-paper.ts';
import {MARKETS} from '../../ops/config/enable-willy-trend-4h.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('decision 367: every Willy trade-signal scanner goes on the paper account at 4h, nothing else changes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vnedge-willy-all-'));t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const configFile = path.join(dir, 'config.json');
  const cfg = structuredClone(DEFAULT_CONFIG) as any;
  cfg.timeframes = ['5m', '15m', '1h', '4h'];
  cfg.scanners[WILLY_SCANNERS[0]] = {enabled: false, symbols: null, timeframes: null, exitMode: 'both', inputs: {keep: 1}};
  const before = JSON.stringify(cfg);fs.writeFileSync(configFile, before);
  assert.equal(WILLY_SCANNERS.length, 35);assert.ok(!WILLY_SCANNERS.includes('wyckoff-range-engine'), 'the quarantined script stays off');
  const dry = enableWillyAll({configFile, root}) as any;
  assert.equal(dry.dryRun, true);assert.equal(fs.readFileSync(configFile, 'utf8'), before, 'a dry run writes nothing');
  assert.equal(dry.accountCells.after - dry.accountCells.before, 35 * MARKETS.length);
  const done = enableWillyAll({configFile, root, apply: true}) as any;
  assert.equal(fs.readFileSync(done.backup, 'utf8'), before);
  const next = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  for (const id of WILLY_SCANNERS) {
    assert.equal(next.scanners[id].enabled, true);assert.equal(next.scanners[id].reader, 4);
    assert.deepEqual(next.scanners[id].pairs, MARKETS.map(symbol => ({symbol, tf: '4h'})));
  }
  assert.deepEqual(next.scanners[WILLY_SCANNERS[0]].inputs, {keep: 1}, 'other fields are kept');
  for (const id of WILLY_SCANNERS) delete next.scanners[id], delete cfg.scanners[id];
  assert.deepEqual(next, cfg, 'nothing else changes: no shadow book, no tracker, no caps');
  assert.equal((enableWillyAll({configFile, root, apply: true}) as any).configChanged, false, 'a second run changes nothing');
  const live = JSON.parse(fs.readFileSync(configFile, 'utf8'));live.execution.mode = 'live';fs.writeFileSync(configFile, JSON.stringify(live));
  assert.throws(() => enableWillyAll({configFile, root, apply: true}), /paper|validation/);
});
