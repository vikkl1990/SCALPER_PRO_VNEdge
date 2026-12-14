import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DEFAULT_CONFIG} from '../src/config.ts';
import {Db} from '../src/db.ts';
import {listTrackers} from '../src/incubator/tracker.ts';
import {enableWillyTrend,MARKETS,SCANNERS,TRACKER} from '../../ops/config/enable-willy-trend-4h.ts';

test('decision 365: the Willy trend pair goes on paper at 4h only, with a watch-only tracker on the other timeframes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vnedge-willy-'));t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const configFile = path.join(dir, 'config.json'), dbFile = path.join(dir, 'vnedge.db');
  const cfg = structuredClone(DEFAULT_CONFIG) as any;
  cfg.timeframes = ['5m', '15m', '1h', '4h'];
  cfg.scanners[SCANNERS[0]] = {enabled: false, symbols: null, timeframes: null, exitMode: 'both', inputs: {keep: 1}};
  const before = JSON.stringify(cfg);fs.writeFileSync(configFile, before);
  new Db(dbFile).db.close();
  const dry = enableWillyTrend({configFile, dbFile});
  assert.equal(dry.dryRun, true);assert.equal(fs.readFileSync(configFile, 'utf8'), before, 'a dry run writes nothing');
  const done = enableWillyTrend({configFile, dbFile, apply: true}) as any;
  assert.equal(fs.readFileSync(done.backup, 'utf8'), before);
  const next = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  for (const id of SCANNERS) {
    assert.equal(next.scanners[id].enabled, true);assert.equal(next.scanners[id].reader, 4);
    assert.deepEqual(next.scanners[id].pairs, MARKETS.map(symbol => ({symbol, tf: '4h'})));
  }
  assert.deepEqual(next.scanners[SCANNERS[0]].inputs, {keep: 1}, 'other fields are kept');
  for (const id of SCANNERS) delete next.scanners[id], delete cfg.scanners[id];
  assert.deepEqual(next, cfg, 'nothing else changes');
  const db = new Db(dbFile);
  try { const tr = listTrackers(db).find(x => x.id === TRACKER.id)!; assert.deepEqual(tr.tfs, ['5m', '15m', '1h']);assert.ok(!tr.tfs.includes('4h')); } finally { db.db.close(); }
  const again = enableWillyTrend({configFile, dbFile, apply: true}) as any;
  assert.equal(again.configChanged, false);assert.equal(again.trackerSaved.added, 0);
  const live = JSON.parse(fs.readFileSync(configFile, 'utf8'));live.execution.mode = 'live';fs.writeFileSync(configFile, JSON.stringify(live));
  assert.throws(() => enableWillyTrend({configFile, dbFile, apply: true}), /paper|validation/);
});
