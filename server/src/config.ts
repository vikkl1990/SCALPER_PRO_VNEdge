import {candleReplayBlock} from './paper/basket.ts';
import {readerContractError,labelStyleContractError,type LabelStyleSides} from './scanners/readerFixes.ts';
import {willyNativeReady} from './scanners/willyContracts.ts';
import {scannerPairs} from './scanners/allocation.ts';
import { validateExecutionPlans, type ExecutionPlan } from './paper/executionPlans.ts';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA_DIR = process.env.VNEDGE_DATA_DIR || path.join(ROOT_DIR, 'data');
export const SCRIPTS_DIR = path.join(ROOT_DIR, 'scripts');
export const PINE_DIR = path.join(SCRIPTS_DIR, 'pine');
export const DASHBOARD_DIST = path.join(ROOT_DIR, 'dashboard', 'dist');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

export type ExitMode = 'levels' | 'script' | 'both';

export interface PaperConfig {
  /** Ready entry candidates share a bounded allocation window; exits bypass it. 0 disables. */
  entryBatchMs?: number;
  initialEquity: number;
  riskPerTradePct: number;
  maxLeverage: number;
  /**
   * `risk`: size so the stop loses riskPerTradePct of equity. `quality`: notional = equity × leverage, leverage scaled
   * from minLeverage (no/low score) to maxLeverage (score 100). `margin` (decision 144): a fixed `marginPerTrade` at a
   * leverage chosen from the cell's own shadow record (`marginLeverage`). maxStopLossPct caps modeled stop risk in all modes.
   */
  sizingMode: 'risk' | 'quality' | 'margin';
  /** Decision 146: the account refuses entries whose stop the scanner placed itself (levels source script or mixed). */
  skipScriptStops?: boolean;
  /** Margin sizing: the cash put up per position, in USD. */
  marginPerTrade?: number;
  /**
   * Margin sizing: the leverage per trade from the scanner's record on the same market and timeframe, its last
   * `lookback` closed shadow trades: average net R above `strongAboveR` takes `strong`, below `weakBelowR` takes `weak`,
   * otherwise (or with fewer than `minTrades`) `base`. Delta's ceiling and the stop guard (liquidation beyond the stop)
   * still apply on top.
   */
  marginLeverage?: { base: number; strong: number; weak: number; strongAboveR: number; weakBelowR: number; minTrades: number; lookback: number };
  minLeverage: number;
  /** Model exchange liquidation: position closes when the loss reaches its margin (notional / leverage) less maintenance. */
  liquidation: boolean;
  maintenanceMarginPct: number;
  /** Reject entries whose stop distance is less than this multiple of the round-trip taker fee (0 = off). */
  minRiskFeeRatio: number;
  /**
   * Per-market override of `minRiskFeeRatio`. BTC and ETH trade with tight stops, so costs are a
   * third of every R there; a wider minimum turns them from losing to profitable while the same
   * minimum on alts only removes good trades (decision 21).
   */
  minRiskFeeRatioBySymbol?: Record<string, number>;
  /** Hard cap: the modelled loss at the stop may never exceed this % of equity, in ANY sizing mode (0 = off). */
  maxStopLossPct: number;
  /** Explicit scanner/market/entry-frame rules; context must agree on closed bars. */
  entryAlignments?: Array<{ scannerId: string; symbol: string; tf: string; contextTf: string; emaLen: number }>;
  /** Cells whose ordinary maker offset is anchored to a fresh executable quote; fresh evidence required. */
  makerQuoteCells?: Array<{scannerId:string;symbol:string;tf:string}>;
  /** Explicit prospective policy: maker fills require fresh post-placement tape, never candle inference. */
  makerTapeCells?: Array<{scannerId:string;symbol:string;tf:string}>;
  /** Small account-only paper trials of the completed-minute reclaim entry. */
  reclaimTrials?: Array<{enabled: boolean; scannerId: string; symbol: string; tf: '15m'; pullbackAtr: number; setupMinutes: number; orderMinutes: number; sizeScale: number; maxDailyEntries: number; minSignalBarAtr?: number; maxStopLossPct?: number}>;
  /**
   * Reject entries whose signal bar closed more than this many seconds ago (0 = off).
   * Measured bar-close lag on this feed: median 11 s, p90 71 s, worst 234 s on thin symbols
   * (their websocket candle simply arrives late), so 300 s passes every legitimate run while
   * still blocking the restart replays that acted on bars 3 h old.
   */
  maxSignalAgeSec: number;
  /** Cross the live spread when a fresh quote exists: buy at the ask, sell at the bid (falls back to the slippage model). */
  useSpread: boolean;
  /** A quote older than this is not used for spread crossing. */
  quoteMaxAgeMs: number;
  /**
   * With `useSpread`, refuse an entry that cannot be priced off a fresh top-of-book instead of
   * assuming the reference price plus slippage. Exits are never gated on a quote. Leave this off
   * until the quote feed is proven, or a silent book outage stops all trading.
   */
  requireQuote: boolean;
  feeRatePct: number;
  /** Fee for take-profit limit fills (maker). */
  makerFeeRatePct: number;
  /**
   * Tax charged on top of every trading fee, in percent of the fee. Delta India adds 18% GST to the
   * published 0.05% / 0.02% rates, so the real cost is 0.059% taker and 0.0236% maker.
   */
  feeTaxPct?: number;
  /**
   * Delta India's Scalper Offer: no closing fee when a futures position is closed within the window
   * of opening (30 min BTCUSD/ETHUSD, 15 min others; partial closes qualify; liquidations and the
   * listed contracts do not). The account must opt in on Delta ("Join Now"), so it is off by default.
   */
  scalperOffer?: { enabled: boolean; majors: string[]; majorsMinutes: number; othersMinutes: number; excluded: string[]; /** Known account enrollment time; earlier trades cannot use the waiver. */ joinedAt?: number; verification?: { source: 'delta-india-trading-preferences'; accountHash: string; connectionRevision: string; verifiedAt: number; effectiveFrom: number } };
  slippageBps: number;
  /** Additional impact/latency beyond a real quote or observed book crossing; fallback slippage is replaced. */
  quotedSlippageBps?: number;
  tpSplit: [number, number, number];
  breakEvenAfterTp1: boolean;
  /**
   * Trailing stop, in R (0 = off). Once the position's favourable excursion reaches
   * `trailAfterR`, the stop follows the best price seen, `trailDistanceR` behind it, and never
   * moves against the position. It replaces the break-even jump, which exits a runner flat.
   * The trail is updated from a bar only after that bar's exits have been checked, so it can
   * never use a high the stop had not yet seen.
   */
  trailAfterR: number;
  trailDistanceR: number;
  /**
   * Proportional give-back (percent, 0 = off). When set, an armed trail keeps
   * `peak × (1 − giveBack)` instead of sitting a fixed `trailDistanceR` behind the peak. It is
   * tight in absolute terms while the trade is small and loose once it runs, which is the
   * opposite of a fixed distance and the point of it.
   */
  trailGiveBackPct: number;
  /**
   * Volatility trail (0 = off): the stop follows the best price by `trailAtrMult` × ATR, measured
   * from the ATR now rather than the risk fixed at entry. An R-based trail keeps a constant
   * distance while the market's own range changes underneath it; this one widens when the market
   * gets noisy and tightens when it calms. Armed by `trailAfterR` like the others.
   */
  trailAtrMult: number;
  /**
   * Profit floor (0 = off). Once the trade has shown `floorAtR`, the stop may never sit below
   * `floorKeepR` of profit. Unlike a trail it does not keep tightening, so it banks a small
   * gain without capping the trade; the trail still takes over at `trailAfterR`.
   */
  floorAtR: number;
  floorKeepR: number;
  /**
   * Time stop (0 = off). A position still below `staleMinR` after this many bars is closed at
   * market: the money is better used elsewhere and these rarely recover.
   */
  staleBars: number;
  staleMinR: number;
  allowReversal: boolean;
  /**
   * Minimum open result, in R, before an opposite signal is allowed to close the position.
   * 0 (the default) reverses on every opposite signal. A positive value means "only bank a
   * reversal once the trade is actually ahead"; a losing position is left to its stop instead.
   */
  reversalMinR: number;
  /**
   * Take what is there when a profitable trade stops working: once it has been `minR` ahead, an
   * opposite turn of its own timeframe's trend (close against an EMA of `emaLen` closes) closes it
   * at market instead of waiting for the trail to give back 40% of the peak. The far ceiling is
   * untouched — a trade that keeps trending still runs (decision 27).
   */
  trendExit?: { enabled: boolean; emaLen: number; minR: number };
  /**
   * Refuse entries that disagree with the trend.
   *
   * `mode` is the default for every scanner: `follow` takes longs only above the EMA and shorts only
   * below, `fade` is the opposite (a mean-reversion scanner is meant to buy dips), `off` takes every
   * signal. A scanner overrides it with its own `trendGate`. `tf` is the timeframe the trend is
   * measured on — empty means the signal's own; a higher one is aggregated from it and only ever
   * reads bars that had closed when the signal fired. `tfs` limits the gate to signals on those
   * timeframes (unset or empty: every timeframe), so a fast timeframe can trade both ways while a
   * slower one keeps to the trend.
   */
  trendGate?: { enabled: boolean; emaLen: number; tf: string; mode: TrendGateMode; tfs?: string[] };
  /**
   * Per-market exit overrides. A market's volatility decides how far a trade travels before it turns,
   * so the point at which protection should arm is not the same on BTCUSD as on a small alt. Only the
   * keys given are overridden; everything else falls back to the global policy.
   */
  exitBySymbol?: Record<string, ExitOverride>;
  /**
   * Decision 197: per-timeframe exit overrides, applied between the fleet's policy and the market's. A 15m trade and a
   * 4h trade travel differently: an early profit lock that pays on 15m cut 4h winners short. Empty by default.
   */
  exitByTf?: Record<string, ExitOverride>;
  /**
   * Give back less of the peak as a trade grows: `[[2, 30], [4, 20]]` keeps the flat
   * `trailGiveBackPct` until +2R, then gives back 30%, then 20% past +4R. A runner needs room early
   * and deserves tighter protection once it is large. Empty means one flat percentage at every size.
   */
  trailSteps?: Array<[number, number]>;
  /**
   * Tighten when a trade stops making new highs. After `minutes` without a new peak the give-back is
   * multiplied by `factor` (0.5 halves it). A trade that has stalled is usually over — the median
   * stopped trade sat 44 minutes between its peak and its stop.
   */
  trailStall?: { minutes: number; factor: number };
  /**
   * Decision 178: the market-structure stop (the Vela library's Market Structure Trailing Stop) layered over the trail
   * for the books named: after a change of character on the position's own timeframe the stop sits under the broken
   * leg's local low (over its high for a short) and follows the running close; it only ever tightens. Measured on the
   * trail study's grid at +0.065 → +0.102R a trade by cutting losers before the trail arms.
   */
  structureTrail?: { enabled: boolean; pivot: number; incrPct: number; books: Array<'account' | 'shadow'> };
  /**
   * Close a trade that went a little way and then stopped, before the floor can protect it.
   *
   * The floor arms at `floorAtR`; below that a trade has no protection at all, so one that peaks at
   * +0.5R and turns gives back the half and the full R behind it. On 25 September the owner closed
   * thirteen such trades by hand for +0.43R each while the nine that ran to the stop cost −8.76R.
   * This is that judgement as a rule: once the peak is between `minR` and `maxR` and the trade has
   * gone `minutes` without a new high, take what is there.
   */
  earlyStall?: { minR: number; maxR: number; minutes: number };
  /**
   * Early adverse cut (under study, decision 128): a trade that is already `r` or worse within its first `minutes`
   * is closed at market instead of riding to the full stop. The shadow book's stop-outs sit at a median −0.46R
   * thirty minutes in and 64% are past −0.5R at an hour, while 2% of its winners ever are.
   */
  earlyCut?: { r: number; minutes: number };
  /**
   * How a candle that touches both the stop and a target is resolved.
   *
   * A 1m bar records the extremes but not their order, so a minute that reaches both is ambiguous.
   * `stop-first` books the stop, which is the pessimistic reading and the default. `target-first` is
   * the optimistic one; the gap between them is the most that finer data than 1m could ever be
   * worth, which is how decision 40 measured whether tick capture is needed at all.
   */
  barOrder?: 'stop-first' | 'target-first';
  /**
   * Widen an ATR-fallback stop to the narrowest distance the fee filter accepts, rather than letting
   * `minRiskFeeRatio` reject the trade.
   *
   * A stop is only worth having if the move it risks is large against the round trip, but the filter
   * answers that by refusing the trade — and on a market whose ATR is small against the fee it
   * refuses most of them: `structure-anchored-vwap` on SOLUSD lost 28 of 54 signals that way at a
   * 1.0xATR fallback. Widening keeps the trade at an honest size instead, since R is measured from
   * the stop actually used. Only the fallback is widened; a stop the script published is never moved.
   */
  widenStopToFee?: boolean;
  fallbackAtrSl: number;
  /**
   * Decision 113: under exit mode `script` the bot's targets, trail, floor and time stop are off and the
   * script's own exits close the trade; a script that published no stop gets this many ATR as a disaster
   * stop, so sizing keeps a risk basis and a runaway cannot happen.
   */
  scriptDisasterStopAtr?: number;
  /**
   * Decision 159: trades of exit-mode `script` scanners trail. From this time (epoch ms) a position keeps the strategy's
   * own exits and adds the bot's trail and profit floor, so a run the strategy hands back is protected; in the account
   * (decision 159) and the shadow book (decision 161). A position already open when it
   * takes effect is protected too, its trail measured from that moment and price, never from an earlier peak (decision 160).
   * Unset: off.
   */
  scriptExitTrailFrom?: number;
  fallbackRR: [number, number, number];
  /**
   * What a script's own targets are allowed to do. `use`: they replace the ladder (the default so
   * far). `widen`: they may only push a ladder leg further out, never closer — a script cannot cap a
   * trade below the fleet's targets. `ignore`: the ladder always, the script's targets are advisory.
   */
  scriptTargets?: 'use' | 'widen' | 'ignore';
  /**
   * A trade the margin can only fund at less than this share of its intended size is refused
   * instead of taken as a scrap: a $30-risk idea funded at $0.30 cannot earn back its fees
   * (decision 53). 0 = off (the default); the VM runs 0.5.
   */
  minSizeShare?: number;
  /** Account-wide count ceiling; 0 disables only this ceiling. */
  maxOpenPositions: number;
  // ---- execution realism (phase 2) ----
  /** `tape`: fill on Delta's trade stream (1m candles only when the tape is silent > tapeFallbackMs). `candles`: legacy 1-minute candle fills. */
  fillSource: 'candles' | 'tape';
  /** Resting take-profit limits (tape mode): `through` needs a print beyond the level, `touch` fills on a print at the level. */
  limitFill: 'touch' | 'through';
  /**
   * Decision 185: the entry as a resting maker limit instead of a market order at the close. On the timeframes named,
   * the order rests `atr` ATR of the signal bar back from the signal price for `bars` bars of the signal's timeframe, fills
   * at its own price as a maker the first time price trades through it (or touches it, per `limitFill`), and lapses
   * otherwise. The stop is measured from the fill. Measured across the fleet's scanners with the spread paid: a limit at
   * the signal price against the market entry, 1h +133.4R vs +77.5R and 4h +66.3R vs −71.7R. Paper only while an
   * exchange executor is attached (its entries are market orders).
   */
  limitEntry?: { enabled: boolean; tfs: string[]; atr: number; bars: number; books: Array<'account' | 'shadow'>;
    /** The offset per timeframe, over `atr`. Measured with the spread paid: 1h 0.1 ATR back +185.5R against +145.2R at the signal price (50 cells better, 30 worse); 4h nothing beats the signal price on breadth. */
    atrByTf?: Record<string, number> };
  /** Book-depth assumption: USD notional that moves the price 1 bp; market fills add notional / depthUsdPerBp bps of slippage (0 = fixed slippageBps only). */
  depthUsdPerBp: number;
  /** Tape mode: a signal's entry fills at the first print after signal time + latencyMs (candles mode fills immediately). */
  latencyMs: number;
  /**
   * A market entry is decided at one price and fills after `latencyMs` at another, while its stop and targets stay where
   * the decision put them. When the price has run this many R against the trade in between, the first target is that
   * much closer and the stop that much further: cancel the fill instead (0 = off). Decision 334.
   */
  maxFillDriftR?: number;
  /** Decision 339: ATR charged past the level on a stop filled from a bar (backtests and the candle fallback); 0 = at the level. */
  stopSlipAtr?: number;
  /** Tape mode: fall back to 1m candles when no print arrived for this long. */
  tapeFallbackMs: number;
  /** Charge Delta funding (rate × notional, sign by side) to open positions at every funding timestamp. */
  fundingCharges: boolean;
  fundingGuard?: { enabled: boolean; leadMinutes: number; maxAgeSec: number; scalpMaxR: number; swingMaxR: number };
}

/**
 * The parts of the exit policy a market or a scanner may override. Everything not named here stays
 * global, so an override is always a small, readable difference from the fleet's rules.
 */
export type ExitOverride = Partial<Pick<PaperConfig,
  'floorAtR' | 'floorKeepR' | 'trailAfterR' | 'trailGiveBackPct' | 'trailAtrMult' | 'earlyCut' |
  'breakEvenAfterTp1' | 'trendExit' | 'structureTrail' | 'fallbackRR' | 'tpSplit' | 'scriptTargets' | 'trailSteps' | 'trailStall' | 'earlyStall' | 'fallbackAtrSl' | 'staleBars'>>;

/** How one scanner treats the trend: with it, against it, or ignoring it. */
export type TrendGateMode = 'follow' | 'fade' | 'off';

export interface ScannerConfig {
  enabled: boolean;
  /** Entry protection only: convert to ATR, permit native levels, or inherit the legacy policy when absent. */
  entryProtection?: 'atr' | 'native';
  /** Explicit market variant; absence inherits the fleet's entry policy. */
  entryExecution?: 'market';
  /** Scanner-specific passive entry; expiry is wall-clock minutes, not a whole signal candle. */
  entryLimit?: { tfs:string[]; atr:number; minutes:number };
  /**
   * This scanner's own `paper.minRiskFeeRatio` (decision 344): its entries need a stop of at least this many
   * round trips of cost. `paper.minRiskFeeRatioBySymbol` still wins on a market that sets one. Unset: the fleet's.
   */
  minRiskFeeRatio?: number;
  /** Removed from the dashboard list (kept disabled); restorable. */
  hidden?: boolean;
  symbols: string[] | null;
  timeframes: string[] | null;
  exitMode: ExitMode;
  /** Generic derivation rule for scripts that never phrase a trade call (see scanners/rules.ts). */
  rule?: GenericRule | null;
  /**
   * Which of a script's outputs may become entries: its `alert()` messages, its `alertcondition()`
   * titles, its plotted shapes, or a derived rule. Unset means all of them, which over-reads scripts
   * that draw a marker on every bar of a trend as well as calling a trade (decision 48).
   */
  sources?: Array<'alert' | 'alertcondition' | 'shape' | 'derived' | 'label'>;
  /** Only entries whose label starts with one of these may open a trade (decision 67); unset: every label. */
  labels?: string[];
  /** Explicit (market, timeframe) pairs this scanner trades (decision 70). When set, replaces the symbols × timeframes product. */
  pairs?: Array<{ symbol: string; tf: string }>;
  /** Read every entry the other way (decision 67). */
  invert?: boolean;
  /**
   * Decision 195: the scanner's explicit contract for its titles — an alertcondition() title, a shape title or a label
   * text (whole, case-insensitive) → `long`, `short`, or `none` (not an entry). It overrides the word and geometry
   * inference, which is a guess.
   */
  sides?: Record<string, 'long' | 'short' | 'none'>;
  /** Reader-2 exact label-text/style contract for ambiguous glyphs. */
  labelStyles?: LabelStyleSides;
  /** Decision 195: the plot (and oscillator mode/levels) a generic rule reads; a live run will not trade an unpinned generic rule. */
  rulePin?: { plot: string; mode?: 'zero' | 'obos'; ob?: number; os?: number } | null;
  /** Rising edge only: a condition or shape true on consecutive bars is one entry, on its first bar (decision 57). */
  edge?: boolean;
  /**
   * Decision 241: the reader revision this scanner's outputs are read with. Unset or 1: the reader its record was earned
   * under. 2: reversal alerts close the side they name first, closing and failure titles are not entries, "Dn" is a
   * direction. Part of the reading, so opting in starts a new record.
   */
  /** 3: explicit author lifecycle; only validated adapters or context-only roles. */
  /** 1 legacy, 2 reader fixes, 3 native Willy adapter, 4 reader fixes plus structure labels read by price. */
  reader?: 1 | 2 | 3 | 4;
  /** IANA timezone the script's sessions and clock functions run in (default Etc/UTC; session scripts usually mean America/New_York). */
  timezone?: string;
  /** Per-script Pine `input.*` overrides keyed by variable name or title (see pine/inputs.ts). */
  inputs?: Record<string, number | string | boolean>;

  /** Overrides `paper.trendGate.mode` for this scanner: a dip-buyer should not be forced to follow. */
  trendGate?: TrendGateMode;
  /** The timeframes the trend gate covers for this scanner, replacing `paper.trendGate.tfs` (the gate must still be enabled). */
  trendGateTfs?: string[];
  /** Decision 338: the timeframes whose signals are faded, replacing `invert` (e.g. fade 5m, follow 1h). */
  invertTfs?: string[];
  /**
   * This scanner's own exit rules. A breakout scanner that runs and a mean-reversion scanner that
   * takes a quick 1R do not want the same trail or the same target ladder; where they differ, the
   * scanner says so here and the rest still comes from the fleet's policy. Applied on top of
   * `paper.exitBySymbol`, because the scanner knows its trades better than the market does.
   */
  exit?: ExitOverride;
}

export interface ExecutionConfig {
  /** Maximum age of an entry command that has never reached the order ledger. Exits do not expire. */
  entryCommandMaxAgeSec?: number;
  /** `paper` runs the internal simulator. `dry-run` logs the exact exchange order payloads without sending. `testnet` sends them to Delta's demo account (needs API keys). */
  mode: 'paper' | 'dry-run' | 'testnet';
  /** Place exchange-side reduce-only stop + take-profit orders after each paper entry (cancel/replace on break-even). */
  bracket: boolean;
  /** Reconcile the exchange account with paper positions every N seconds (0 = off). */
  reconcileSec: number;
  /** Production host is only selectable when this is true AND env DELTA_LIVE=1; even then only market orders with reduce-only exits are sent. */
  allowProduction: boolean;
  /** How long to wait for the exchange to confirm a market order before treating its fill as unknown (seconds). */
  confirmSec?: number;
  /** How often resting bracket orders are checked for fills the paper book has not seen (seconds; 0 = off). */
  sweepSec?: number;
}

export interface SymbolUniverse {
  /** `list`: use `symbols` as given. `top`: the `top` most-traded Delta perpetuals by 24h turnover. `all`: every live Delta perpetual. */
  mode: 'list' | 'top' | 'all';
  top: number;
  /** Symbols never scanned (illiquid or unwanted), applied in top/all modes. */
  exclude: string[];
}

export interface MlConfig {
  /** Skip entries whose predicted win probability is below this (0 = off). */
  minProb: number;
  /** When a script publishes no score, use the ML probability (×100) as the quality score for leverage. */
  useAsScore: boolean;
}

/**
 * The incubator: disabled scanner/market pairs are screened daily, the promising ones trade in a
 * shadow book on live data, and those that prove themselves there are proposed for promotion.
 * A backtest screen over tens of thousands of pairs finds hundreds of lucky ones, so promotion rests
 * only on shadow trades taken after the pair was picked. See docs/DECISIONS.md, decision 17.
 */
export interface IncubatorConfig {
  /** Pair coverage agents share the existing screen queue and promotion pipeline. */
  agents?: { enabled: boolean; maxJobsPerDay: number; scannersPerJob: number; marketsPerJob: number; refreshDays: number; budgetMinutes: number };
  /** Run shadow pairs in the bot. The daily screen is a separate job (`npm run incubate`). */
  enabled: boolean;
  tf: string;
  /** Decision 106: the screen rotates through these timeframes night by night (`tf` is the fallback when absent). */
  tfs?: string[];
  /** Most liquid USD perpetuals screened, by 24h turnover, and the turnover floor. */
  /** Cap on the markets one screen covers; the universe is what the market gate allows today (or the turnover top-N when the gate has no verdicts). */
  universeTop: number;
  minTurnoverUsd: number;
  /** Shadow pairs running at once (each is one script run per bar close). */
  maxShadow: number;
  screen: { bars: number; slices: number; minTrades: number; minProfitFactor: number; minWindowsUp: number; stressBps: number;
    /** A candidate must be positive in BOTH halves of its screen history (the halves discipline, decision 55). */
    requireBothHalves?: boolean;
    /** Holdout admission (decision 88): the pass is judged on the first (1 − holdoutShare) of the history; the last holdoutShare, never looked at for the pass, must be positive on its own with at least minHoldoutTrades trades. */
    holdoutShare?: number; minHoldoutTrades?: number; requireHoldout?: boolean;
    /** Decision 108: how many scripts quarantined for a runtime failure (a timeout, a hang, a runtime gap, memory) get one more screen per night; 0 turns the retry off. */
    retryPerNight?: number;
    /** Decision 115: on these timeframes the screen skips markets whose volatility cannot clear the cost rule at the fallback stop. */
    quietFilterTfs?: string[] };
  /**
   * The promotion gate. `pool: 'cohort'` judges a scanner on every shadow market it runs at once
   * (see `cohortStats`); `'pair'` judges each market on its own, which takes months per market.
   */
  gate: {
    minTrades: number; minDays: number; minPfR: number; minPositiveWeeksPct: number; minAvgR: number;
    maxOverlapPct: number; maxDays: number; failPfR: number;
    pool: 'cohort' | 'pair'; minPositiveMarketsPct: number; minMarketTrades: number;
    /** Slow timeframes need longer to produce a sample; `maxDays` is the fallback. */
    maxDaysByTf: Record<string, number>;
    /** Decision 132: per-timeframe sample floors for `pool: 'pair'`; `minTrades` / `minDays` are the fallbacks. A 4h pair cannot produce 30 trades in 14 days. */
    minTradesByTf?: Record<string, number>;
    minDaysByTf?: Record<string, number>;
    /** Decision 106: a shadow pair with no shadow trade for this many days is retired; it holds a slot and proves nothing. */
    staleDays?: number;
    /** Decision 108: the stale cap per timeframe; a 4h pair cannot trade in 21 days what a 15m pair does. `staleDays` is the fallback. */
    staleDaysByTf?: Record<string, number>;
    /** Decision 108: the positive-weeks share is only asked once this many weeks have closed a trade; one or two weeks cannot be 60% positive and still be a sample. */
    minWeeks?: number;
    /** Decision 177: the mean R must stand this many standard errors above zero (0 turns it off). At n = 30 the mean alone cannot be told from noise. */
    minT?: number;
    /**
     * Off unless set. When enabled, a proposal also needs a one-sided normal p-value at most
     * `alpha / trials`, where trials is the number of incubator cells judged in that decision
     * (candidates, shadow, and proposals). This is Bonferroni, not a claim about the whole catalogue.
     */
    multipleTesting?: { enabled: boolean; alpha?: number };
    /** Decision 177: no proposal for the fleet on a market under this 24h turnover (0 turns it off); a slot is not spent where the fills will not exist. */
    minTurnoverUsd?: number;
  };
  /**
   * How shadow slots are filled: each scanner×timeframe is admitted on several markets at once, and
   * how many depends on how often that timeframe trades. Measured over 28 markets: 0.77 trades per
   * market-day on 15m, 0.28 on 1h, 0.064 on 4h — so a pooled 30-trade sample takes 8 days on 15m
   * with 5 markets, 14 on 1h with 8, and 39 on 4h with 12. `default` covers anything unlisted.
   */
  admit: { cohortMarkets: Record<string, number>; minCohortMarkets: number
    /** Decision 132: how long a passing screen keeps a candidate eligible for a slot (the nightly walk re-screens it in time). Was 8 days, which stranded candidates while the book was full. */
    candidateMaxAgeDays?: number;
    /** Bounded research rotation, only for idle cells without a filled trade or working position. */
    rotation?: { enabled: boolean; maxPerDay: number; idleDaysByTf: Record<string, number>; cooldownDays: number };
    /** Decision 132: in `pool: 'pair'` mode, the most shadow cells one scanner may hold at a timeframe (`cohortMarkets` is the fallback). */
    maxPerScannerTf?: Record<string, number>;
    /**
     * Decision 182: shadow capacity reserved for what the screen score starves. Each entry holds `slots` shadow pairs
     * matching its filter (any timeframe or market when unset), filled first from matching candidates by score, over
     * and above `maxShadow`; an active pair counts against the first entry it matches. A 4h pair costs a sixteenth of a
     * 15m pair's runs, so the reserved pool is cheap.
     */
    reserve?: Array<{ tfs?: string[]; markets?: string[]; slots: number }>;
};
  promote: { maxPerWeek: number; maxFleet: number;
    /** False removes allocation-count quotas only; evidence and execution risk checks still apply. Omitted preserves legacy caps. */
    countLimitsEnabled?: boolean;
    /** Decision 106: no more live cells than this on one market, or for one scanner, so the fleet spreads across pairs. */
    maxPerMarket?: number; maxPerScanner?: number;
    /** Promote gate proposals into the fleet without the owner's click, within maxPerWeek and maxFleet (decision 55). */
    auto?: boolean;
    /** Paper-only evidence review cadence; fresh closes can request a review after five minutes. */
    reviewMinutes?: number };
  demote: { window: number; minTrades: number; maxPfR: number;
    /** Decision 106: a live cell with no account trade for this many days is proposed for demotion; it holds a slot and does nothing. */
    silentDays?: number;
    /** Decision 179: the silent cap per timeframe; a 4h cell trades about once in 16 days, so 14 days demoted every 4h cell ever promoted. `silentDays` is the fallback. */
    silentDaysByTf?: Record<string, number>;
    /** Decision 109: a live cell whose market the gate has refused (or not judged) for this many consecutive days is proposed for demotion. */
    marketOutDays?: number;
    /** Decision 112: a live cell with this many cost-rule refusals and no open in `costStarvedDays` is proposed for demotion; 0 turns it off. */
    costStarvedRefusals?: number; costStarvedDays?: number };
  /** A pair that failed shadow is not screened again for this long. */
  cooldownDays: number;
  /** Decision 116: the account takes every shadow pair's signals under its own gates and caps — the shadow book as the fleet. */
  mirror?: { enabled: boolean;
    /** Decision 177: the account copies a pair's entries only once it has this many shadow closes with a net R above `minNetR`; it was copying pairs from the day they entered shadow, before any record, and those trades lost. */
    minTrades?: number; minNetR?: number;
    /** Decision 177: no copy on a market under this 24h turnover (0 turns it off). */
    minTurnoverUsd?: number;
    /** Reduced-size exploration in paper only. Each global pilot cap accepts 0 to disable it; account limits still apply. */
    pilot?: { sizeScale: number; maxDailyEntries: number; maxOpenPositions: number;
      /** Optional reserved quotas within enabled totals: frames below 1h scalp, 1h and above swing. A zero horizon quota blocks that horizon. */
      byHorizon?: Record<'scalp' | 'swing', { maxDailyEntries: number; maxOpenPositions: number }> } };
  /**
   * Largest share of the risk budget one contract may consume before a market is skipped: contracts
   * are indivisible, so above this the bot can only take one contract or none and position sizing
   * stops meaning anything (decision 31).
   */
  maxContractRiskShare: number;
}

export interface AutoTuneConfig {
  /** Re-tune scanner symbol lists automatically after warm-up and every `intervalHours`. */
  enabled: boolean;
  minTrades: number;
  minProfitFactor: number;
  intervalHours: number;
  /** Out-of-sample gate: keep a scanner×symbol only when its walk-forward OOS result passes (falls back to in-sample when no walk-forward data). */
  oos: OosTuneConfig;
  /** Also tune each scanner's timeframe list: every configured (symbol, tf) pair is evaluated separately. */
  tuneTimeframes: boolean;
}

export interface OpsConfig {
  /** UTC hour of the nightly SQLite snapshot into data/backups. */
  backupHourUtc: number;
  /** Snapshots older than this are deleted after every backup run. */
  backupKeepDays: number;
  /** Rotate data/logs/vnedge.log when it exceeds this size. */
  logMaxBytes: number;
  /** Rotated files kept (vnedge.log.1 … .N). */
  logMaxFiles: number;
  /** Worker queue depth that counts as "too deep" for the queue alert. */
  queueDepthAlert: number;
  /** Free disk space (MB) on the data volume below which an alert fires. */
  diskLowMb: number;
  /** Clock drift versus Delta server time above which a warning is logged / alerted. */
  driftWarnMs: number;
  /** Max time graceful shutdown waits for in-flight script runs before exiting. */
  shutdownTimeoutMs: number;
}

export interface AlertsConfig {
  /** Telegram target; `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` override these (preferred: keeps the token out of config.json). */
  telegram: { botToken: string; chatId: string };
  /** Alert when equity falls this far (%) below its all-time peak. */
  drawdownPct: number;
  /** Send a message on every closed live trade. */
  onTrade: boolean;
  /** UTC hour of the daily summary; null disables it. */
  dailySummaryHourUtc: number | null;
  /** A condition that stays active is re-sent at most every this many minutes. */
  repeatMinutes: number;
  /** Hard cap on messages per hour (dedupe + rate limit). */
  maxPerHour: number;
}

export interface AppConfig {
  executionPlans?: ExecutionPlan[];
  ops: OpsConfig;
  alerts: AlertsConfig;
  symbols: string[];
  universe: SymbolUniverse;
  ml: MlConfig;
  autoTune: AutoTuneConfig;
  incubator: IncubatorConfig;
  timeframes: string[];
  historyBars: number;
  paper: PaperConfig;
  execution: ExecutionConfig;
  risk: RiskConfig;
  scanners: Record<string, ScannerConfig>;
  validation: ValidationConfig;
}

/** Portfolio risk layer (phase 3). Percentages are of equity at the start of the period / of current equity. */
export interface RiskConfig {
  enabled: boolean;
  /** Kill switch: no new entries when the UTC day's loss reaches this % of the day-start equity (0 = off). */
  maxDailyLossPct: number;
  /** Kill switch: same for the ISO week (Monday 00:00 UTC). */
  maxWeeklyLossPct: number;
  /** Close every open position when a kill switch trips. */
  closeAllOnKill: boolean;
  /** Total open + pending count ceiling; 0 disables only this ceiling. */
  maxPositionsTotal: number;
  /** Per-market open + pending count ceiling; 0 disables only this ceiling. */
  maxPositionsPerSymbol: number;
  /** Cap |Σ side × notional × corr(symbol, BTCUSD)| as % of equity (0 = off). Correlation over the last `corrBars` closed bars of the entry timeframe. */
  maxBetaExposurePct: number;
  corrBars: number;
  /** After this many consecutive losing trades a scanner pauses for cooldownMinutes (0 = off). */
  cooldownAfterLosses: number;
  cooldownMinutes: number;
  /** After any account stop on a market, all scanners and directions wait this long before re-entry (0 = off). */
  reentryCooldownMinutes: number;
  /** One entry per side per window across the account (0 = off): the 06:00 IST triples were three same-side entries inside two minutes. */
  burstWindowSec: number;
  /**
   * The burst window does not refuse an entry on a market where a same-side entry was just taken (decision 349):
   * two scanners agreeing on one market in one bar. `maxPositionsPerSymbol` still bounds it. Unset: refused as any burst.
   */
  burstSameMarketFree?: boolean;
  /** Drawdown-scaled sizing: when the equity drawdown from its peak is ≥ ddPct, multiply leverage/risk by leverageMult (largest matching ddPct wins). */
  ddScale: Array<{ ddPct: number; leverageMult: number }>;
  /**
   * Decision 188: what the ddScale drawdown is measured from. 'capital' (the default): the loss below the starting capital,
   * so an account still above what it started with trades at full size however far it is off its peak; a ddPct of 0 then
   * means any amount below the start. 'peak': the drawdown from the highest equity reached.
   */
  ddFrom: 'capital' | 'peak';
  perScannerMaxPositions: number;
  /** A scanner stops entering for the day when its realized loss today reaches this % of day-start equity (0 = off). */
  perScannerDailyLossPct: number;
  /** Markets today (decision 56): a market must be liquid, volatile enough to pay the round trip, and not losing recently. */
  marketGate?: {
    enabled: boolean;
    /** Timeframe the ATR test reads (default 15m). */
    tf?: string;
    /** Crypto markets only: Delta's tokenized stocks, ETFs, indices and metals are neither traded nor screened (default true). */
    cryptoOnly?: boolean;
    /** 24 h turnover floor in USD (0 = off) — a dead-market guard; the book rule below judges tradability. */
    minTurnoverUsd: number;
    /** Book rule (decision 56b): walk the level-2 book for this notional both ways; the round-trip cost (spread + slippage + fee) must stay under `maxBookCostPct` (either 0 = off). */
    probeNotionalUsd?: number; maxBookCostPct?: number;
    /** Fresh depth at final entry quantity replaces the cached fixed-size book veto. */
    freshDepth?: boolean;
    /** ATR as a share of price must be at least this many round-trip costs (the market's own book cost when known, else the fee; 0 = off). */
    minAtrFeeMult: number;
    /** The book's recent record on the market: at least `minTrades` closed trades in `lookbackDays` with PF below `minPf` blocks it. */
    lookbackDays: number; minTrades: number; minPf: number;
    refreshMinutes: number;
    exempt?: string[];
  };
  regime: {
    enabled: boolean;
    /** Skip entries when ATR(14) / price × 100 is below this. */
    minAtrPct: number;
    /** Explicit per-scanner ATR floors; other regime and execution-cost checks still apply. */
    minAtrPctByScanner?: Record<string,number>;
    /** Skip entries on Saturday/Sunday (UTC). */
    noWeekend: boolean;
    /** Whipsaw gate (decision 66/70): skip entries when the entry timeframe's Kaufman efficiency ratio over 20 closed bars is below this (0 = off). */
    minEr?: number;
    /** Scanner ids exempt from the regime filter. */
    exempt: string[];
  };
}

export const DEFAULT_CONFIG: AppConfig = {
  ops: { backupHourUtc: 2, backupKeepDays: 14, logMaxBytes: 10 * 1024 * 1024, logMaxFiles: 5, queueDepthAlert: 200, diskLowMb: 500, driftWarnMs: 2000, shutdownTimeoutMs: 20_000 },
  alerts: { telegram: { botToken: '', chatId: '' }, drawdownPct: 10, onTrade: false, dailySummaryHourUtc: 0, repeatMinutes: 60, maxPerHour: 30 },
  symbols: ['BTCUSD', 'ETHUSD'],
  universe: { mode: 'list', top: 20, exclude: [] },
  ml: { minProb: 0, useAsScore: false },
  incubator: {
    agents: { enabled: false, maxJobsPerDay: 24, scannersPerJob: 4, marketsPerJob: 3, refreshDays: 7, budgetMinutes: 15 },
    enabled: true, tf: '15m', tfs: ['15m', '1h', '4h'], universeTop: 40, minTurnoverUsd: 1_000_000, maxShadow: 100,
    screen: { bars: 4000, slices: 7, minTrades: 20, minProfitFactor: 1.2, minWindowsUp: 5, stressBps: 10, requireBothHalves: true, holdoutShare: 0.3, minHoldoutTrades: 8, requireHoldout: true, retryPerNight: 20, quietFilterTfs: ['5m', '15m'] },
    gate: {
      minTrades: 30, minDays: 14, minPfR: 1.2, minPositiveWeeksPct: 60, minAvgR: 0.1, maxOverlapPct: 50, maxDays: 45, failPfR: 1.0, minT: 2, minTurnoverUsd: 5_000_000,
      pool: 'cohort', minPositiveMarketsPct: 50, minMarketTrades: 3, maxDaysByTf: { '1h': 60, '4h': 90 }, minTradesByTf: {}, minDaysByTf: {},
      staleDays: 21, staleDaysByTf: { '1h': 30, '4h': 45 }, minWeeks: 3, multipleTesting: { enabled: false, alpha: 0.05 },
    },
    admit: { rotation: { enabled: false, maxPerDay: 12, idleDaysByTf: { '15m': 7, '1h': 14, '4h': 28 }, cooldownDays: 3 }, cohortMarkets: { default: 5, '1h': 8, '4h': 12 }, minCohortMarkets: 3,
      reserve: [{ tfs: ['4h'], markets: ['BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD'], slots: 80 }, { tfs: ['4h'], slots: 200 }] },
    promote: { maxPerWeek: 2, maxFleet: 20, countLimitsEnabled: true, auto: false, maxPerMarket: 2, maxPerScanner: 6, reviewMinutes: 15 },
    demote: { window: 50, minTrades: 30, maxPfR: 0.9, silentDays: 14, silentDaysByTf: { '1h': 30, '4h': 60 }, marketOutDays: 3, costStarvedRefusals: 5, costStarvedDays: 14 },
    cooldownDays: 30,
    mirror: { enabled: false, minTrades: 5, minNetR: 0, minTurnoverUsd: 2_000_000 },
    maxContractRiskShare: 0.5,
  },
  autoTune: { enabled: false, minTrades: 30, minProfitFactor: 1.2, intervalHours: 6, oos: { enabled: false, minTrades: 10, minProfitFactor: 1.1, minPositiveWeeks: 2 }, tuneTimeframes: false },
  timeframes: ['15m'],
  historyBars: 1000,
  paper: {
    initialEquity: 100_000,
    riskPerTradePct: 1,
    maxLeverage: 10,
    sizingMode: 'risk',
    marginPerTrade: 150,
    skipScriptStops: false,
    marginLeverage: { base: 5, strong: 20, weak: 5, strongAboveR: 0.05, weakBelowR: -0.05, minTrades: 5, lookback: 30 },
    minLeverage: 5,
    liquidation: true,
    maintenanceMarginPct: 0.5,
    minRiskFeeRatio: 4,
    maxStopLossPct: 2,
    maxSignalAgeSec: 300,
    useSpread: true,
    quoteMaxAgeMs: 10_000,
    requireQuote: false,
    feeRatePct: 0.05,
    makerFeeRatePct: 0.02,
    feeTaxPct: 18,
    scalperOffer: { enabled: false, majors: ['BTCUSD', 'ETHUSD'], majorsMinutes: 30, othersMinutes: 15, excluded: ['PAXGUSD', 'SLVONUSD', 'XAUTUSD'] },
    slippageBps: 2,
    quotedSlippageBps: 0,
    tpSplit: [0.4, 0.3, 0.3],
    breakEvenAfterTp1: true,
    trailAfterR: 0,
    trailDistanceR: 1,
    trailGiveBackPct: 0,
    trailAtrMult: 0,
    floorAtR: 0,
    floorKeepR: 0,
    staleBars: 0,
    staleMinR: 0,
    allowReversal: true,
    reversalMinR: 0,
    trendExit: { enabled: false, emaLen: 20, minR: 1 },
    trendGate: { enabled: false, emaLen: 50, tf: '', mode: 'follow' },
    exitBySymbol: {},
    trailSteps: [],
    trailStall: { minutes: 0, factor: 1 },
    structureTrail: { enabled: false, pivot: 14, incrPct: 100, books: ['shadow'] },
    fallbackAtrSl: 1.5,
    scriptDisasterStopAtr: 3,
    // decision 159: account trades of script-exit scanners opened from 20 October 2026 13:30 UTC trail; earlier ones are left as they were
    scriptExitTrailFrom: Date.UTC(2026, 9, 20, 13, 30),
    fallbackRR: [1, 2, 3],
    minSizeShare: 0,
    maxOpenPositions: 20,
    fillSource: 'candles',
    limitFill: 'through',
    limitEntry: { enabled: true, tfs: ['1h', '4h'], atr: 0, atrByTf: { '1h': 0.1 }, bars: 2, books: ['account', 'shadow'] },
    depthUsdPerBp: 0,
    latencyMs: 1500,
    maxFillDriftR: 0.3,
    tapeFallbackMs: 5000,
    fundingCharges: true,
    fundingGuard: { enabled: false, leadMinutes: 5, maxAgeSec: 120, scalpMaxR: 0.1, swingMaxR: 0.2 },
  },
  execution: { mode: 'paper', bracket: true, reconcileSec: 60, allowProduction: false, confirmSec: 15, sweepSec: 10 },
  risk: {
    enabled: true,
    maxDailyLossPct: 15,
    maxWeeklyLossPct: 30,
    closeAllOnKill: false,
    maxPositionsTotal: 8,
    maxPositionsPerSymbol: 2,
    maxBetaExposurePct: 0,
    corrBars: 20,
    cooldownAfterLosses: 0,
    cooldownMinutes: 120,
    reentryCooldownMinutes: 60,
    burstWindowSec: 120,
    ddScale: [{ ddPct: 0, leverageMult: 0.5 }],
    ddFrom: 'capital',
    perScannerMaxPositions: 4,
    perScannerDailyLossPct: 0,
    regime: { enabled: true, minAtrPct: 0.30, noWeekend: true, exempt: [] },
    marketGate: { enabled: false, tf: '15m', cryptoOnly: true, minTurnoverUsd: 250_000, probeNotionalUsd: 750, maxBookCostPct: 0.25, freshDepth: false, minAtrFeeMult: 4, lookbackDays: 14, minTrades: 5, minPf: 1.0, refreshMinutes: 60, exempt: [] },
  },
  scanners: {},
  validation: {
    history: { enabled: true, days: 60, chunkBars: 4000, delayMs: 250, backtestBars: 0 },
    walkForward: { days: 60, trainDays: 10, testDays: 3, stepDays: 1, autoRun: false },
    consensus: { enabled: false, minScanners: 2, windowBars: 1 },
    shadow: { enabled: true, minProb: 0.55 },
  },
};

export const SUPPORTED_TIMEFRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '1d'] as const;
export type Timeframe = (typeof SUPPORTED_TIMEFRAMES)[number];

export const TF_SECONDS: Record<string, number> = {
  '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800,
  '1h': 3600, '2h': 7200, '4h': 14400, '6h': 21600, '1d': 86400,
};

/** Delta resolution → Pine timeframe string (as scripts see `timeframe.period`). */
export const TF_TO_PINE: Record<string, string> = {
  '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30',
  '1h': '60', '2h': '120', '4h': '240', '6h': '360', '1d': 'D',
};

/** Pine timeframe string → Delta resolution. Accepts '60', '240', 'D', '1D', 'W', '1W', 'M'. */
export function pineTfToDelta(tf: string): string | null {
  const t = String(tf).trim().toUpperCase();
  if (/^\d+$/.test(t)) {
    const m = Number(t);
    for (const [delta, secs] of Object.entries(TF_SECONDS)) if (secs === m * 60) return delta;
    return null;
  }
  if (t === 'D' || t === '1D') return '1d';
  if (t === 'W' || t === '1W') return '1w';
  if (t === 'M' || t === '1M') return '1M';
  const m = t.match(/^(\d+)([SHDWM])$/);
  if (m) {
    const n = Number(m[1]);
    if (m[2] === 'H') return pineTfToDelta(String(n * 60));
    if (m[2] === 'D' && n === 1) return '1d';
    if (m[2] === 'M') return `${n}M`;
  }
  return null;
}

function deepMerge<T>(base: T, patch: Partial<T> | undefined): T {
  if (!patch || typeof patch !== 'object') return base;
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...(base as any) };
  for (const [k, v] of Object.entries(patch as any)) {
    if (v === undefined) continue;
    const cur = (base as any)?.[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur)) out[k] = deepMerge(cur, v);
    else out[k] = v;
  }
  return out;
}

export function validateConfig(c: AppConfig): string[] {
  const errs: string[] = [];
  if (!Array.isArray(c.symbols) || (c.symbols.length === 0 && c.universe?.mode === 'list')) errs.push('symbols must be a non-empty array');
  if (!['list', 'top', 'all'].includes(c.universe?.mode)) errs.push('universe.mode must be list|top|all');
  if (!(c.universe.top >= 1 && c.universe.top <= 300)) errs.push('universe.top must be 1..300');
  if (!Array.isArray(c.timeframes) || c.timeframes.length === 0) errs.push('timeframes must be a non-empty array');
  for (const tf of c.timeframes || []) if (!(tf in TF_SECONDS)) errs.push(`unsupported timeframe ${tf}`);
  if (!(c.historyBars >= 200 && c.historyBars <= 4000)) errs.push('historyBars must be 200..4000');
  const p = c.paper;
  if(p.entryBatchMs!==undefined&&(!Number.isInteger(p.entryBatchMs)||p.entryBatchMs<0||p.entryBatchMs>5000))errs.push('paper.entryBatchMs must be 0..5000 milliseconds');
  for (const [id,sc] of Object.entries(c.scanners??{})) if (sc.entryProtection !== undefined && !['atr','native'].includes(sc.entryProtection)) errs.push(`scanner ${id}: entryProtection must be atr|native`);
  for (const [id,sc] of Object.entries(c.scanners??{})) if (sc.minRiskFeeRatio !== undefined && !(Number.isFinite(sc.minRiskFeeRatio) && sc.minRiskFeeRatio >= 0)) errs.push(`scanner ${id}: minRiskFeeRatio must be ≥ 0`);
  for (const [id,sc] of Object.entries(c.scanners??{})) if (sc.entryExecution !== undefined && (sc.entryExecution !== 'market' || sc.entryLimit)) errs.push(`scanner ${id}: entryExecution must be market without entryLimit`);
  for (const [id,sc] of Object.entries(c.scanners??{})) if (sc.entryLimit && (!Array.isArray(sc.entryLimit.tfs) || !sc.entryLimit.tfs.length || sc.entryLimit.tfs.some(tf=>!(tf in TF_SECONDS)) || !Number.isFinite(sc.entryLimit.atr) || sc.entryLimit.atr<0 || sc.entryLimit.atr>2 || !Number.isFinite(sc.entryLimit.minutes) || sc.entryLimit.minutes<1 || sc.entryLimit.minutes>240)) errs.push(`scanner ${id}: invalid entryLimit`);
  const fg = p.fundingGuard;
  if (fg && (typeof fg.enabled !== "boolean" || !Number.isFinite(fg.leadMinutes) || fg.leadMinutes < 1 || fg.leadMinutes > 60 || !Number.isFinite(fg.maxAgeSec) || fg.maxAgeSec < 10 || fg.maxAgeSec > 600 || !Number.isFinite(fg.scalpMaxR) || fg.scalpMaxR <= 0 || fg.scalpMaxR > 2 || !Number.isFinite(fg.swingMaxR) || fg.swingMaxR <= 0 || fg.swingMaxR > 2)) errs.push("invalid paper.fundingGuard settings");
  if (!(p.initialEquity > 0)) errs.push('paper.initialEquity must be > 0');
  if (!(p.riskPerTradePct > 0 && p.riskPerTradePct <= 20)) errs.push('paper.riskPerTradePct must be 0..20');
  if (!(p.maxLeverage >= 1 && p.maxLeverage <= 200)) errs.push('paper.maxLeverage must be 1..200');
  if (!['risk', 'quality', 'margin'].includes(p.sizingMode)) errs.push('paper.sizingMode must be risk|quality|margin');
  if (p.sizingMode === 'margin') {
    if (!(Number(p.marginPerTrade) > 0)) errs.push('paper.marginPerTrade must be > 0 in margin sizing');
    const m = p.marginLeverage;
    if (!m || ![m.base, m.strong, m.weak].every(v => Number.isFinite(v) && v >= 1 && v <= 200)) errs.push('paper.marginLeverage base/strong/weak must be 1..200');
    else if (!(m.minTrades >= 1 && m.lookback >= m.minTrades && m.strongAboveR >= m.weakBelowR)) errs.push('paper.marginLeverage needs lookback ≥ minTrades ≥ 1 and strongAboveR ≥ weakBelowR');
  }
  if (!(p.minLeverage >= 1 && p.minLeverage <= p.maxLeverage)) errs.push('paper.minLeverage must be 1..maxLeverage');
  if (!(p.maintenanceMarginPct >= 0 && p.maintenanceMarginPct < 5)) errs.push('paper.maintenanceMarginPct must be 0..5');
  if (!(Number.isFinite(p.minRiskFeeRatio) && p.minRiskFeeRatio >= 0)) errs.push('paper.minRiskFeeRatio must be ≥ 0');
  if (p.maxFillDriftR !== undefined && !(Number.isFinite(p.maxFillDriftR) && p.maxFillDriftR >= 0)) errs.push('paper.maxFillDriftR must be ≥ 0');
  if (p.stopSlipAtr !== undefined && !(Number.isFinite(p.stopSlipAtr) && p.stopSlipAtr >= 0 && p.stopSlipAtr <= 1)) errs.push('paper.stopSlipAtr must be 0..1');
  if (!(Number.isFinite(p.maxStopLossPct) && p.maxStopLossPct >= 0 && p.maxStopLossPct <= 100)) errs.push('paper.maxStopLossPct must be 0..100');
  if (p.makerQuoteCells !== undefined) {
    if (!Array.isArray(p.makerQuoteCells)) errs.push('paper.makerQuoteCells must be an array');
    else {
      const seen=new Set<string>();
      for(const r of p.makerQuoteCells) {
        if(!r || typeof r.scannerId!=='string' || !r.scannerId.trim() || !/^[A-Z0-9]+USD$/.test(r.symbol) || !TF_SECONDS[r.tf]) errs.push('invalid paper.makerQuoteCells rule');
        const key=`${r?.scannerId}|${r?.symbol}|${r?.tf}`;
        if(seen.has(key)) errs.push('duplicate paper.makerQuoteCells rule');
        seen.add(key);
      }
      if(p.makerQuoteCells.length && (!p.useSpread || !(p.quoteMaxAgeMs>0))) errs.push('paper.makerQuoteCells requires executable quotes and quoteMaxAgeMs > 0');
    }
  }
  if (p.makerTapeCells !== undefined) {
    if (!Array.isArray(p.makerTapeCells)) errs.push('paper.makerTapeCells must be an array');
    else {
      const seen=new Set<string>();
      for(const r of p.makerTapeCells){
        if(!r||typeof r.scannerId!=='string'||!r.scannerId.trim()||!/^[A-Z0-9]+USD$/.test(r.symbol)||!TF_SECONDS[r.tf])errs.push('invalid paper.makerTapeCells rule');
        const key=`${r?.scannerId}|${r?.symbol}|${r?.tf}`;
        if(seen.has(key))errs.push('duplicate paper.makerTapeCells rule');seen.add(key);
      }
      if(p.makerTapeCells.length&&(!p.requireQuote||!p.useSpread||!(p.quoteMaxAgeMs>0)))errs.push('paper.makerTapeCells requires fresh executable quotes');
    }
  }
  if (p.entryAlignments !== undefined) {
    if (!Array.isArray(p.entryAlignments)) errs.push('paper.entryAlignments must be an array');
    else {
      const seen = new Set<string>();
      for (const r of p.entryAlignments) {
        if (!r || !r.scannerId || !/^[A-Z0-9]+USD$/.test(r.symbol) || !TF_SECONDS[r.tf] || !TF_SECONDS[r.contextTf] || TF_SECONDS[r.contextTf] <= TF_SECONDS[r.tf] || TF_SECONDS[r.contextTf] % TF_SECONDS[r.tf] !== 0 || !Number.isInteger(r.emaLen) || r.emaLen < 2 || r.emaLen > 500) errs.push('invalid paper.entryAlignments rule');
        const key = `${r?.scannerId}|${r?.symbol}|${r?.tf}`;
        if (seen.has(key)) errs.push('duplicate paper.entryAlignments rule');
        seen.add(key);
      }
    }
  }
  if (!(Number.isFinite(p.maxSignalAgeSec) && p.maxSignalAgeSec >= 0)) errs.push('paper.maxSignalAgeSec must be ≥ 0');
  if (p.reclaimTrials !== undefined) {
    const keys = new Set<string>();
    if (!Array.isArray(p.reclaimTrials)) errs.push('paper.reclaimTrials must be an array');
    else for (const r of p.reclaimTrials) {
      if (!r || typeof r.enabled !== 'boolean' || !r.scannerId || !/^[A-Z0-9]+USD$/.test(r.symbol) || r.tf !== '15m'
        || !Number.isFinite(r.pullbackAtr) || r.pullbackAtr < 0 || r.pullbackAtr > 2
        || !Number.isInteger(r.setupMinutes) || r.setupMinutes < 2 || r.setupMinutes > 30
        || !Number.isInteger(r.orderMinutes) || r.orderMinutes < 1 || r.orderMinutes > 5
        || (r.minSignalBarAtr !== undefined && (!Number.isFinite(r.minSignalBarAtr) || r.minSignalBarAtr <= 0 || r.minSignalBarAtr > 20 || r.sizeScale !== 1))
        || (r.maxStopLossPct !== undefined && (r.minSignalBarAtr === undefined || !Number.isFinite(r.maxStopLossPct) || r.maxStopLossPct <= 0 || r.maxStopLossPct > 100))
        || !(r.sizeScale > 0 && r.sizeScale <= 1) || !Number.isInteger(r.maxDailyEntries) || r.maxDailyEntries < 1 || r.maxDailyEntries > 10) errs.push('invalid paper.reclaimTrials rule');
      const key = `${r?.scannerId}|${r?.symbol}|${r?.tf}`;
      if (keys.has(key)) errs.push('duplicate paper.reclaimTrials rule');
      keys.add(key);
    }
  }
  if (p.earlyCut && !(p.earlyCut.r < 0 && p.earlyCut.r > -1 && p.earlyCut.minutes > 0)) errs.push('paper.earlyCut needs r between −1 and 0 and minutes > 0');
  if (typeof p.useSpread !== 'boolean') errs.push('paper.useSpread must be boolean');
  if(c.risk.marketGate?.freshDepth!==undefined && typeof c.risk.marketGate.freshDepth!=='boolean') errs.push('risk.marketGate.freshDepth must be boolean');
  if (c.risk.marketGate?.freshDepth && !(p.quoteMaxAgeMs>0)) errs.push('fresh depth requires paper.quoteMaxAgeMs > 0');
  if (!(Number.isFinite(p.quoteMaxAgeMs) && p.quoteMaxAgeMs >= 0)) errs.push('paper.quoteMaxAgeMs must be ≥ 0');
  if (p.requireQuote && !p.useSpread) errs.push('paper.requireQuote needs paper.useSpread');
  if (p.requireQuote && !(p.quoteMaxAgeMs > 0)) errs.push('paper.requireQuote needs paper.quoteMaxAgeMs > 0');
  if (!(p.feeRatePct >= 0 && p.feeRatePct < 1)) errs.push('paper.feeRatePct must be 0..1');
  if (!(p.makerFeeRatePct >= 0 && p.makerFeeRatePct < 1)) errs.push('paper.makerFeeRatePct must be 0..1');
  if (p.feeTaxPct !== undefined && !(p.feeTaxPct >= 0 && p.feeTaxPct <= 100)) errs.push('paper.feeTaxPct must be 0..100');
  if (p.trendExit && !(p.trendExit.emaLen >= 2 && p.trendExit.minR >= 0)) errs.push('paper.trendExit needs emaLen ≥ 2 and minR ≥ 0');
  for (const [tf, o] of Object.entries(p.exitByTf ?? {})) {
    if (!(tf in TF_SECONDS)) errs.push(`paper.exitByTf.${tf}: unknown timeframe`);
    if (o.floorAtR !== undefined && !(o.floorAtR >= 0)) errs.push(`paper.exitByTf.${tf}.floorAtR must be ≥ 0`);
    if (o.floorKeepR !== undefined && !(o.floorKeepR >= 0 && (o.floorAtR === undefined || o.floorKeepR <= o.floorAtR))) errs.push(`paper.exitByTf.${tf}.floorKeepR must be ≥ 0 and not above floorAtR`);
    if (o.trailAfterR !== undefined && !(o.trailAfterR >= 0)) errs.push(`paper.exitByTf.${tf}.trailAfterR must be ≥ 0`);
  }
  for (const [sym, o] of Object.entries(p.exitBySymbol ?? {})) {
    if (o.floorAtR !== undefined && !(o.floorAtR >= 0)) errs.push(`paper.exitBySymbol.${sym}.floorAtR must be ≥ 0`);
    if (o.floorKeepR !== undefined && !(o.floorKeepR >= 0)) errs.push(`paper.exitBySymbol.${sym}.floorKeepR must be ≥ 0`);
    if (o.trailAfterR !== undefined && !(o.trailAfterR >= 0)) errs.push(`paper.exitBySymbol.${sym}.trailAfterR must be ≥ 0`);
    if (o.trailGiveBackPct !== undefined && !(o.trailGiveBackPct >= 0 && o.trailGiveBackPct <= 100)) errs.push(`paper.exitBySymbol.${sym}.trailGiveBackPct must be 0..100`);
    if (o.fallbackRR && !(o.fallbackRR.length === 3 && o.fallbackRR.every(v => v > 0))) errs.push(`paper.exitBySymbol.${sym}.fallbackRR needs three positive multiples`);
    if (o.tpSplit && !(o.tpSplit.length === 3 && Math.abs(o.tpSplit.reduce((a, b) => a + b, 0) - 1) < 1e-6)) errs.push(`paper.exitBySymbol.${sym}.tpSplit must be three fractions summing to 1`);
  }
  if (p.trailSteps?.length && !p.trailSteps.every(x => Array.isArray(x) && x.length === 2 && x[0] > 0 && x[1] >= 0 && x[1] <= 100)) errs.push('paper.trailSteps must be [atR, giveBackPct] pairs');
  if (p.trailStall && !(p.trailStall.minutes >= 0 && p.trailStall.factor > 0 && p.trailStall.factor <= 1)) errs.push('paper.trailStall needs minutes ≥ 0 and 0 < factor ≤ 1');
  if (p.scriptExitTrailFrom !== undefined && !(Number.isFinite(p.scriptExitTrailFrom) && p.scriptExitTrailFrom >= 0)) errs.push('paper.scriptExitTrailFrom must be an epoch time in ms');
  if (p.scriptDisasterStopAtr !== undefined && !(p.scriptDisasterStopAtr >= 0.5 && p.scriptDisasterStopAtr <= 10)) errs.push('paper.scriptDisasterStopAtr must be 0.5..10');
  if (p.earlyStall && !(p.earlyStall.minutes >= 0 && p.earlyStall.minR >= 0 && p.earlyStall.maxR >= p.earlyStall.minR)) errs.push('paper.earlyStall needs minutes ≥ 0 and 0 ≤ minR ≤ maxR');
  const copyPilot = c.incubator?.mirror?.pilot;
  if (copyPilot) {
    if (c.execution.mode !== 'paper') errs.push('incubator.mirror.pilot requires paper execution');
    if (!(Number.isFinite(copyPilot.sizeScale) && copyPilot.sizeScale > 0 && copyPilot.sizeScale <= 1)) errs.push('copy pilot sizeScale must be >0 and <=1');
    for (const n of [copyPilot.maxDailyEntries, copyPilot.maxOpenPositions]) if (!Number.isInteger(n) || n < 0) errs.push('copy pilot limits must be non-negative integers (0 disables the cap)');
    if (copyPilot.byHorizon !== undefined) {
      const buckets = ['scalp', 'swing'].map(k => copyPilot.byHorizon?.[k as 'scalp' | 'swing']);
      if (buckets.some(b => !b || [b.maxDailyEntries,b.maxOpenPositions].some(n => !Number.isInteger(n) || n < 0))) errs.push('copy pilot horizon limits must include scalp and swing with non-negative integer quotas');
      else for (const key of ['maxDailyEntries','maxOpenPositions'] as const) if (copyPilot[key] > 0 && buckets.reduce((n,b) => n + b![key],0) > copyPilot[key]) errs.push(`copy pilot horizon ${key} quotas must fit within the total`);
    }
  }
  if (p.trendGate) {
    if (!(p.trendGate.emaLen >= 2)) errs.push('paper.trendGate.emaLen must be ≥ 2');
    if (!['follow', 'fade', 'off'].includes(p.trendGate.mode)) errs.push('paper.trendGate.mode must be follow|fade|off');
    if (p.trendGate.tf && !(p.trendGate.tf in TF_SECONDS)) errs.push(`paper.trendGate.tf ${p.trendGate.tf} is not a known timeframe`);
    if (p.trendGate.tfs !== undefined && (!Array.isArray(p.trendGate.tfs) || p.trendGate.tfs.some(tf => !(tf in TF_SECONDS)))) errs.push('paper.trendGate.tfs must list known timeframes');
  }
  if (!(Number.isFinite(p.trailAfterR) && p.trailAfterR >= 0)) errs.push('paper.trailAfterR must be ≥ 0 (0 = off)');
  if (!(Number.isFinite(p.trailGiveBackPct) && p.trailGiveBackPct >= 0 && p.trailGiveBackPct < 100)) errs.push('paper.trailGiveBackPct must be in [0, 100)');
  if (!(Number.isFinite(p.trailAtrMult) && p.trailAtrMult >= 0)) errs.push('paper.trailAtrMult must be ≥ 0 (0 = off)');
  if (!Number.isFinite(p.reversalMinR)) errs.push('paper.reversalMinR must be a number (0 = reverse on every opposite signal)');
  if (!(Number.isFinite(p.floorAtR) && p.floorAtR >= 0)) errs.push('paper.floorAtR must be ≥ 0 (0 = off)');
  if (p.floorAtR > 0 && !(p.floorKeepR >= 0 && p.floorKeepR < p.floorAtR)) errs.push('paper.floorKeepR must be ≥ 0 and below floorAtR');
  if (!(Number.isFinite(p.staleBars) && p.staleBars >= 0)) errs.push('paper.staleBars must be ≥ 0 (0 = off)');
  if (p.trailAfterR > 0 && !(p.trailGiveBackPct > 0) && !(Number.isFinite(p.trailDistanceR) && p.trailDistanceR > 0)) errs.push('paper.trailDistanceR must be > 0 when trailing is on without trailGiveBackPct');
  if (!(Array.isArray(p.tpSplit) && p.tpSplit.length === 3 && p.tpSplit.every(v => Number.isFinite(v) && v >= 0 && v <= 1) && Math.abs(p.tpSplit.reduce((a, b) => a + b, 0) - 1) < 1e-6)) errs.push('paper.tpSplit must be 3 numbers summing to 1');
  if (p.scriptTargets !== undefined && !['use', 'widen', 'ignore'].includes(p.scriptTargets)) errs.push('paper.scriptTargets must be use|widen|ignore');
  // Target overrides must be validated at every supported scope, including scanner configuration.
  const targetOverrides = [...Object.entries(p.exitByTf??{}).map(([k,v])=>[`paper.exitByTf.${k}`,v] as const),
    ...Object.entries(p.exitBySymbol??{}).map(([k,v])=>[`paper.exitBySymbol.${k}`,v] as const),
    ...Object.entries(c.scanners??{}).filter(([,v])=>v.exit!==undefined).map(([k,v])=>[`scanners.${k}.exit`,v.exit!] as const)];
  for(const [name,o] of targetOverrides){
    if(o.breakEvenAfterTp1!==undefined&&typeof o.breakEvenAfterTp1!=='boolean')errs.push(`${name}.breakEvenAfterTp1 must be boolean`);
    if(o.trendExit&&!(typeof o.trendExit.enabled==='boolean'&&o.trendExit.emaLen>=2&&o.trendExit.minR>=0))errs.push(`${name}.trendExit is invalid`);
    if(o.structureTrail&&!(typeof o.structureTrail.enabled==='boolean'&&Number.isInteger(o.structureTrail.pivot)&&o.structureTrail.pivot>=1&&o.structureTrail.incrPct>=0&&Array.isArray(o.structureTrail.books)&&o.structureTrail.books.every(b=>['account','shadow'].includes(b))))errs.push(`${name}.structureTrail is invalid`);
    if(o.scriptTargets!==undefined&&!['use','widen','ignore'].includes(o.scriptTargets))errs.push(`${name}.scriptTargets must be use|widen|ignore`);
    if(o.fallbackRR!==undefined&&(!Array.isArray(o.fallbackRR)||o.fallbackRR.length!==3||!o.fallbackRR.every((n,i,a)=>Number.isFinite(n)&&n>0&&(i===0||n>a[i-1]))))errs.push(`${name}.fallbackRR must be three increasing positive values`);
    if(o.tpSplit!==undefined&&(!Array.isArray(o.tpSplit)||o.tpSplit.length!==3||!o.tpSplit.every(n=>Number.isFinite(n)&&n>=0&&n<=1)||Math.abs(o.tpSplit.reduce((a,b)=>a+b,0)-1)>1e-6))errs.push(`${name}.tpSplit must be three fractions summing to one`);
  }
  if (p.minSizeShare !== undefined && !(Number.isFinite(p.minSizeShare) && p.minSizeShare >= 0 && p.minSizeShare <= 1)) errs.push('paper.minSizeShare must be 0..1');
  if (!(Array.isArray(p.fallbackRR) && p.fallbackRR.length === 3 && p.fallbackRR.every((v, i, a) => Number.isFinite(v) && v > 0 && (i === 0 || v > a[i - 1])))) errs.push('paper.fallbackRR must be 3 numbers');
  for(const [id,sc] of Object.entries(c.scanners??{}))if(sc.enabled&&candleReplayBlock(id))errs.push(`scanner ${id}: requires an isolated basket shadow execution plan; ordinary scanning is unsupported`);
  errs.push(...validateExecutionPlans(c.executionPlans, TF_SECONDS, c));
  if (p.scalperOffer?.joinedAt !== undefined && !(Number.isFinite(p.scalperOffer.joinedAt) && p.scalperOffer.joinedAt >= 0)) errs.push('paper.scalperOffer.joinedAt must be an epoch timestamp in milliseconds');
  const offerProof=p.scalperOffer?.verification;
  if(offerProof && (offerProof.source!=='delta-india-trading-preferences'||!/^[a-f0-9]{64}$/.test(offerProof.accountHash)||typeof offerProof.connectionRevision!=='string'||!offerProof.connectionRevision||![offerProof.verifiedAt,offerProof.effectiveFrom].every(n=>Number.isSafeInteger(n)&&n>0)||offerProof.effectiveFrom<offerProof.verifiedAt)) errs.push('paper.scalperOffer.verification must contain account-bound evidence with no backdating');
  if (p.quotedSlippageBps !== undefined && !(Number.isFinite(p.quotedSlippageBps) && p.quotedSlippageBps >= 0 && p.quotedSlippageBps < 10_000)) errs.push('paper.quotedSlippageBps must be 0..10000');
  if (!(Number.isFinite(p.slippageBps) && p.slippageBps >= 0 && p.slippageBps < 10_000)) errs.push('paper.slippageBps must be 0..10000');
  if (!(Number.isFinite(p.fallbackAtrSl) && p.fallbackAtrSl > 0)) errs.push('paper.fallbackAtrSl must be positive');
  if (!Number.isInteger(p.maxOpenPositions) || p.maxOpenPositions < 0) errs.push('paper.maxOpenPositions must be a non-negative integer (0 disables the cap)');
  if (!['paper', 'dry-run', 'testnet'].includes(c.execution?.mode)) errs.push('execution.mode must be paper|dry-run|testnet');
  if (!(c.ml?.minProb >= 0 && c.ml?.minProb < 1)) errs.push('ml.minProb must be 0..1');
  if (!(c.autoTune?.minTrades >= 1 && c.autoTune?.minProfitFactor >= 0 && c.autoTune?.intervalHours >= 1)) errs.push('autoTune.minTrades ≥ 1, minProfitFactor ≥ 0, intervalHours ≥ 1');
  errs.push(...validateRealismAndRisk(c));
  errs.push(...validateExtendedConfig(c));
  errs.push(...validateOpsConfig(c));
  const inc = c.incubator;
  if (inc !== undefined) {
    if(inc.agents!==undefined){
      const a=inc.agents;
      if(!a||typeof a.enabled!=='boolean')errs.push('incubator.agents.enabled must be boolean');
      for(const [key,max] of [['maxJobsPerDay',48],['scannersPerJob',8],['marketsPerJob',3],['refreshDays',30],['budgetMinutes',30]] as const)
        if(!a||!Number.isInteger(a[key])||a[key]<1||a[key]>max)errs.push(`incubator.agents.${key} must be 1..${max}`);
    }
    if (!(inc.tf in TF_SECONDS)) errs.push('incubator.tf must be a supported timeframe');
    if (inc.tfs && (!inc.tfs.length || inc.tfs.some(t => !(t in TF_SECONDS)))) errs.push('incubator.tfs must list supported timeframes');
    if (!(inc.maxShadow >= 0 && inc.maxShadow <= 1000)) errs.push('incubator.maxShadow must be 0..1000');
    if (!(inc.universeTop >= 1 && inc.universeTop <= 500)) errs.push('incubator.universeTop must be 1..500');
    if (!(inc.gate?.minTrades >= 1 && inc.gate?.minDays >= 0 && inc.gate?.maxDays > inc.gate?.minDays)) errs.push('incubator.gate needs minTrades ≥ 1 and maxDays > minDays');
    if (!(inc.gate?.failPfR < inc.gate?.minPfR)) errs.push('incubator.gate.failPfR must be below minPfR');
    if (inc.demote?.costStarvedRefusals !== undefined && !(Number.isInteger(inc.demote.costStarvedRefusals) && inc.demote.costStarvedRefusals >= 0 && inc.demote.costStarvedRefusals <= 1000)) errs.push('incubator.demote.costStarvedRefusals must be 0..1000');
    if (inc.demote?.costStarvedDays !== undefined && !(inc.demote.costStarvedDays >= 1 && inc.demote.costStarvedDays <= 60)) errs.push('incubator.demote.costStarvedDays must be 1..60');
    if (inc.demote?.marketOutDays !== undefined && !(inc.demote.marketOutDays >= 1 && inc.demote.marketOutDays <= 60)) errs.push('incubator.demote.marketOutDays must be 1..60');
    if (inc.gate?.minWeeks !== undefined && !(Number.isInteger(inc.gate.minWeeks) && inc.gate.minWeeks >= 0 && inc.gate.minWeeks <= 12)) errs.push('incubator.gate.minWeeks must be 0..12');
    if (inc.gate?.multipleTesting !== undefined) {
      const m = inc.gate.multipleTesting;
      if (!m || typeof m.enabled !== 'boolean' || (m.alpha !== undefined && !(m.alpha > 0 && m.alpha < 1))) errs.push('incubator.gate.multipleTesting needs enabled boolean and alpha in (0, 1)');
    }
    const rotation = inc.admit?.rotation;
    if (rotation && (typeof rotation.enabled !== 'boolean' || !Number.isInteger(rotation.maxPerDay) || rotation.maxPerDay < 0 || rotation.maxPerDay > 50
      || !Number.isFinite(rotation.cooldownDays) || rotation.cooldownDays < 1 || rotation.cooldownDays > 30
      || !rotation.idleDaysByTf || !Object.values(rotation.idleDaysByTf).every(v => Number.isFinite(v) && v >= 7 && v <= 365))) errs.push('incubator.admit.rotation needs maxPerDay 0..50, cooldownDays 1..30 and idle days 7..365');
    if (inc.gate?.staleDaysByTf !== undefined && !Object.values(inc.gate.staleDaysByTf).every(v => v > 0 && v <= 365)) errs.push('incubator.gate.staleDaysByTf values must be 1..365 days');
    if (inc.screen?.retryPerNight !== undefined && !(Number.isInteger(inc.screen.retryPerNight) && inc.screen.retryPerNight >= 0 && inc.screen.retryPerNight <= 200)) errs.push('incubator.screen.retryPerNight must be 0..200');
    if (!(inc.promote?.maxPerWeek >= 0 && inc.promote?.maxFleet >= 1)) errs.push('incubator.promote needs maxPerWeek ≥ 0 and maxFleet ≥ 1');
    if (inc.promote?.countLimitsEnabled !== undefined && typeof inc.promote.countLimitsEnabled !== 'boolean') errs.push('incubator.promote.countLimitsEnabled must be boolean');
    if(inc.promote?.reviewMinutes!==undefined&&(!Number.isInteger(inc.promote.reviewMinutes)||inc.promote.reviewMinutes<5||inc.promote.reviewMinutes>1440))errs.push('incubator.promote.reviewMinutes must be an integer from 5 to 1440');
    if (!(inc.screen?.slices >= 1 && inc.screen?.slices <= 31)) errs.push('incubator.screen.slices must be 1..31');
  }
  return errs;
}

/** Validation for the phase 2/3/5 sections (paper realism, execution, risk). */
export function validateRealismAndRisk(c: AppConfig): string[] {
  const errs: string[] = [];
  const p = c.paper;
  if(p.entryBatchMs!==undefined&&(!Number.isInteger(p.entryBatchMs)||p.entryBatchMs<0||p.entryBatchMs>5000))errs.push('paper.entryBatchMs must be 0..5000 milliseconds');
  if (!['candles', 'tape'].includes(p.fillSource)) errs.push('paper.fillSource must be candles|tape');
  if (!['touch', 'through'].includes(p.limitFill)) errs.push('paper.limitFill must be touch|through');
  if (!(Number.isFinite(p.depthUsdPerBp) && p.depthUsdPerBp >= 0)) errs.push('paper.depthUsdPerBp must be ≥ 0');
  if (!(Number.isFinite(p.latencyMs) && p.latencyMs >= 0 && p.latencyMs <= 60_000)) errs.push('paper.latencyMs must be 0..60000');
  if (!(Number.isFinite(p.tapeFallbackMs) && p.tapeFallbackMs >= 1000 && p.tapeFallbackMs <= 300_000)) errs.push('paper.tapeFallbackMs must be 1000..300000');
  const x = c.execution;
  if (!(Number.isFinite(x.reconcileSec) && x.reconcileSec >= 0)) errs.push('execution.reconcileSec must be ≥ 0');
  if (x.confirmSec !== undefined && !(Number.isFinite(x.confirmSec) && x.confirmSec >= 1 && x.confirmSec <= 120)) errs.push('execution.confirmSec must be 1..120');
  if (x.entryCommandMaxAgeSec !== undefined && !(Number.isFinite(x.entryCommandMaxAgeSec) && x.entryCommandMaxAgeSec >= 1 && x.entryCommandMaxAgeSec <= 300)) errs.push('execution.entryCommandMaxAgeSec must be 1..300');
  if (x.sweepSec !== undefined && !(Number.isFinite(x.sweepSec) && x.sweepSec >= 0)) errs.push('execution.sweepSec must be ≥ 0');
  const r = c.risk;
  if (!r) return errs.concat('risk section missing');
  const pct = (v: number, k: string, max = 100) => { if (!(Number.isFinite(v) && v >= 0 && v <= max)) errs.push(`risk.${k} must be 0..${max}`); };
  pct(r.maxDailyLossPct, 'maxDailyLossPct'); pct(r.maxWeeklyLossPct, 'maxWeeklyLossPct'); pct(r.perScannerDailyLossPct, 'perScannerDailyLossPct');
  pct(r.maxBetaExposurePct, 'maxBetaExposurePct', 100_000);
  if (!Number.isInteger(r.maxPositionsTotal) || r.maxPositionsTotal < 0) errs.push('risk.maxPositionsTotal must be a non-negative integer (0 disables the cap)');
  if (!Number.isSafeInteger(r.maxPositionsPerSymbol) || r.maxPositionsPerSymbol < 0) errs.push('risk.maxPositionsPerSymbol must be an integer ≥ 0 (0 = no count limit)');
  if (!(r.perScannerMaxPositions >= 1)) errs.push('risk.perScannerMaxPositions must be ≥ 1');
  if (!(r.corrBars >= 5 && r.corrBars <= 500)) errs.push('risk.corrBars must be 5..500');
  if (!(r.cooldownAfterLosses >= 0 && r.cooldownMinutes >= 0)) errs.push('risk.cooldownAfterLosses and cooldownMinutes must be ≥ 0');
  if (!((r.reentryCooldownMinutes ?? 0) >= 0 && (r.burstWindowSec ?? 0) >= 0)) errs.push('risk.reentryCooldownMinutes and burstWindowSec must be ≥ 0');
  if (r.ddFrom !== undefined && r.ddFrom !== 'capital' && r.ddFrom !== 'peak') errs.push("risk.ddFrom must be 'capital' or 'peak'");
  if (!Array.isArray(r.ddScale) || r.ddScale.some(d => !(d.ddPct >= 0 && d.ddPct <= 100 && d.leverageMult >= 0 && d.leverageMult <= 1))) errs.push('risk.ddScale must be [{ddPct 0..100, leverageMult 0..1}]');
  if (r.marketGate) { const g = r.marketGate; if (![g.minTurnoverUsd, g.minAtrFeeMult, g.lookbackDays, g.minTrades, g.minPf, g.refreshMinutes, g.probeNotionalUsd ?? 0, g.maxBookCostPct ?? 0].every(v => Number.isFinite(v) && v >= 0) || g.refreshMinutes < 1 || g.lookbackDays < 1) errs.push('risk.marketGate values must be ≥ 0 (refreshMinutes, lookbackDays ≥ 1)'); }
  if (!(r.regime && Number.isFinite(r.regime.minAtrPct) && r.regime.minAtrPct >= 0 && Array.isArray(r.regime.exempt))) errs.push('risk.regime.minAtrPct must be ≥ 0 and exempt an array');
  if (r.regime?.minAtrPctByScanner !== undefined && (!r.regime.minAtrPctByScanner || Array.isArray(r.regime.minAtrPctByScanner) || typeof r.regime.minAtrPctByScanner !== 'object' || Object.values(r.regime.minAtrPctByScanner).some(v=>!Number.isFinite(v)||v<0))) errs.push('risk.regime.minAtrPctByScanner must contain nonnegative finite floors');
  return errs;
}

/** Validation for the Phase 4 `ops` / `alerts` sections (appended; kept separate so the core validator stays untouched). */
export function validateOpsConfig(c: AppConfig): string[] {
  const errs: string[] = [];
  const o = c.ops, a = c.alerts;
  // sections are merged from DEFAULT_CONFIG by ConfigStore; a hand-built config without them is still valid
  if (o === undefined) return errs;
  if (typeof o !== 'object' || o === null) return ['ops must be an object'];
  if (!(Number.isInteger(o.backupHourUtc) && o.backupHourUtc >= 0 && o.backupHourUtc <= 23)) errs.push('ops.backupHourUtc must be 0..23');
  if (!(Number.isFinite(o.backupKeepDays) && o.backupKeepDays >= 1 && o.backupKeepDays <= 3650)) errs.push('ops.backupKeepDays must be 1..3650');
  if (!(Number.isFinite(o.logMaxBytes) && o.logMaxBytes >= 64 * 1024)) errs.push('ops.logMaxBytes must be ≥ 65536');
  if (!(Number.isInteger(o.logMaxFiles) && o.logMaxFiles >= 1 && o.logMaxFiles <= 100)) errs.push('ops.logMaxFiles must be 1..100');
  if (!(Number.isFinite(o.queueDepthAlert) && o.queueDepthAlert >= 1)) errs.push('ops.queueDepthAlert must be ≥ 1');
  if (!(Number.isFinite(o.diskLowMb) && o.diskLowMb >= 0)) errs.push('ops.diskLowMb must be ≥ 0');
  if (!(Number.isFinite(o.driftWarnMs) && o.driftWarnMs >= 100)) errs.push('ops.driftWarnMs must be ≥ 100');
  if (!(Number.isFinite(o.shutdownTimeoutMs) && o.shutdownTimeoutMs >= 0 && o.shutdownTimeoutMs <= 600_000)) errs.push('ops.shutdownTimeoutMs must be 0..600000');
  if (a === undefined) return errs;
  if (typeof a !== 'object' || a === null) return [...errs, 'alerts must be an object'];
  if (!a.telegram || typeof a.telegram.botToken !== 'string' || typeof a.telegram.chatId !== 'string') errs.push('alerts.telegram must be { botToken, chatId } strings');
  if (!(Number.isFinite(a.drawdownPct) && a.drawdownPct > 0 && a.drawdownPct <= 100)) errs.push('alerts.drawdownPct must be 0..100');
  if (typeof a.onTrade !== 'boolean') errs.push('alerts.onTrade must be boolean');
  if (!(a.dailySummaryHourUtc === null || (Number.isInteger(a.dailySummaryHourUtc) && a.dailySummaryHourUtc >= 0 && a.dailySummaryHourUtc <= 23))) errs.push('alerts.dailySummaryHourUtc must be 0..23 or null');
  if (!(Number.isFinite(a.repeatMinutes) && a.repeatMinutes >= 1)) errs.push('alerts.repeatMinutes must be ≥ 1');
  if (!(Number.isFinite(a.maxPerHour) && a.maxPerHour >= 1)) errs.push('alerts.maxPerHour must be ≥ 1');
  return errs;
}

/**
 * The config file and the running bot's copy of it. Every change is written back to the file, and
 * before writing, the store checks that nobody else changed the file since it was read: a stale
 * process used to overwrite hand edits wholesale the next time it saved a scanner change.
 */
export class ConfigStore {
  private cfg: AppConfig;
  private listeners: Array<(next: AppConfig, prev: AppConfig) => void> = [];
  private readonly file: string;
  private seenRevision: string | null = null;
  private checkedRevision: string | null = null;
  private fileError: string | null = null;

  constructor(file = CONFIG_FILE) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.cfg = this.read();
  }

  private read(): AppConfig {
    let stored: Partial<AppConfig> = {};
    let revision: string | null = null;
    let fd: number | undefined;
    try {
      fd = fs.openSync(this.file, 'r');
      revision = this.revision(fs.fstatSync(fd));
      stored = JSON.parse(fs.readFileSync(fd, 'utf8'));
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error();
    } catch (e: any) {
      // Only a genuinely absent first-run file may use defaults. Never include parser excerpts:
      // malformed JSON can contain credentials, and a corrupt saved file must fail closed.
      if (e?.code !== 'ENOENT' || this.seenRevision !== null) throw new Error('Saved configuration is missing, unreadable or invalid; restore a valid config file');
      // A cold process has no in-memory revision. Existing journal state still proves that this
      // is not a first installation: losing config must never reset a trading account to defaults.
      for (const name of ['vnedge.db', 'vnedge.db-wal', 'vnedge.db-shm']) {
        try { fs.lstatSync(path.join(path.dirname(this.file), name)); }
        catch (state: any) { if (state?.code === 'ENOENT') continue; throw new Error('Saved configuration is missing; account state is unavailable'); }
        throw new Error('Saved configuration is missing for an existing account; restore a valid config file');
      }
      // A dangling link is a broken saved configuration, not a first installation.
      try { fs.lstatSync(this.file); throw new Error('Saved configuration is unavailable'); }
      catch (missing: any) { if (missing?.code !== 'ENOENT') throw new Error('Saved configuration is unavailable'); }
    } finally { if (fd !== undefined) fs.closeSync(fd); }
    try {
      const cfg = deepMerge(structuredClone(DEFAULT_CONFIG), stored);
      // per-script specs (scripts/specs.json, tracked): how each script is read — its entry channel,
      // timezone, rule, inputs. They are defaults: anything set in config.json for the scanner wins.
      if (process.env.SPECS !== '0') {
        for (const [id, spec] of Object.entries(loadSpecs())) {
          const cur = cfg.scanners[id];
          cfg.scanners[id] = { enabled: false, symbols: null, timeframes: null, exitMode: 'both', ...spec, ...((cur ?? {}) as Partial<ScannerConfig>) } as ScannerConfig;
        }
      }
      if (process.env.VNEDGE_SYMBOLS) cfg.symbols = process.env.VNEDGE_SYMBOLS.split(',').map(s => s.trim()).filter(Boolean);
      if (process.env.VNEDGE_TIMEFRAMES) cfg.timeframes = process.env.VNEDGE_TIMEFRAMES.split(',').map(s => s.trim()).filter(Boolean);
      if (validateConfig(cfg).length) throw new Error();
      this.seenRevision = revision;
      this.checkedRevision = revision;
      this.fileError = null;
      return cfg;
    } catch { throw new Error('Saved configuration fails validation; restore a valid config file'); }
  }

  private revision(s: fs.Stats): string { return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`; }
  private diskRevision(): string | null {
    try { return this.revision(fs.statSync(this.file)); }
    catch (e: any) { if (e?.code === 'ENOENT' && this.seenRevision === null) return null; throw new Error('Saved configuration is missing or unreadable'); }
  }

  /** Health check only: a disk edit never silently changes the running execution settings. */
  status(): { valid: boolean; error: string | null } {
    try {
      const revision = this.diskRevision();
      if (revision !== this.checkedRevision) {
        const saved = this.seenRevision;
        try { this.read(); } finally { this.seenRevision = saved; }
      }
      this.fileError = null;
    } catch { this.fileError = 'Saved configuration is invalid or unavailable; running with the last valid settings and refusing writes'; }
    return { valid: this.fileError === null, error: this.fileError };
  }

  /** Re-read the file if something else wrote it since we last did, so a change lands on top of it. */
  private refreshIfChangedOnDisk(): void {
    try {
      if (this.diskRevision() === this.seenRevision) return;
      const next = this.read();
      this.cfg = next;
    } catch {
      this.fileError = 'Saved configuration is invalid or unavailable; running with the last valid settings and refusing writes';
      throw new Error(this.fileError);
    }
  }

  get(): AppConfig { return this.cfg; }

  update(patch: Partial<AppConfig>): AppConfig {
    this.refreshIfChangedOnDisk();
    const next = deepMerge(this.cfg, patch);
    const errs = validateConfig(next);
    if (errs.length) throw new Error('Invalid config: ' + errs.join('; '));
    const prev = this.cfg;
    this.save(next);
    this.cfg = next;
    for (const l of this.listeners) l(next, prev);
    return next;
  }

  setScanner(id: string, patch: Partial<ScannerConfig>): ScannerConfig {
    this.refreshIfChangedOnDisk();
    const cur = this.cfg.scanners[id] || { enabled: true, symbols: null, timeframes: null, exitMode: 'both' as ExitMode };
    const next = { ...cur, ...patch };
    if (next.entryProtection !== undefined && !['atr','native'].includes(next.entryProtection)) throw new Error('entryProtection must be atr|native');
    const errors=validateConfig({...this.cfg,scanners:{...this.cfg.scanners,[id]:next}}).filter(e=>e.includes(`scanner ${id}:`));
    if(errors.length)throw new Error(errors.join('; '));
    if (next.symbols && next.symbols.length === 0) next.symbols = null;
    if (next.timeframes && next.timeframes.length === 0) next.timeframes = null;
    // the fleet cap (decision 79): no single save may put more live cells on the box than incubator.promote.maxFleet allows
    const cellsOf = (v: ScannerConfig) => scannerPairs(v,this.cfg.timeframes).length;
    const fleet = (scanners: Record<string, ScannerConfig>) => Object.values(scanners).filter(v => v.enabled && !v.hidden).reduce((n, v) => n + cellsOf(v), 0);
    const cells = fleet({ ...this.cfg.scanners, [id]: next });
    const cap = this.cfg.incubator?.promote?.maxFleet ?? 20;
    // decision 367: a fleet already over the cap (written by an ops script, or a lowered cap) must still shrink;
    // only a save that adds cells beyond the cap is refused
    if (this.cfg.incubator?.promote?.countLimitsEnabled !== false && cells > cap && cells > fleet(this.cfg.scanners)) throw Object.assign(new Error(`refused: the live fleet would have ${cells} cells, above incubator.promote.maxFleet (${cap}); raise the limit deliberately or add fewer pairs`), { status: 400 });
    const cfg = { ...this.cfg, scanners: { ...this.cfg.scanners, [id]: next } };
    this.save(cfg);
    this.cfg = cfg;
    return next;
  }

  onChange(l: (next: AppConfig, prev: AppConfig) => void) { this.listeners.push(l); return () => { this.listeners=this.listeners.filter(x=>x!==l); }; }

  /** Write atomically (temp file + rename), so another process never reads a half-written file. */
  private save(cfg: AppConfig) {
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), {mode:0o600,flag:'wx'});
      fs.renameSync(tmp, this.file);
    } finally { try { fs.unlinkSync(tmp); } catch { /* already renamed */ } }
    this.seenRevision = this.diskRevision();
    this.checkedRevision = this.seenRevision;
    this.fileError = null;
  }
}

// ---------------------------------------------------------------------------------------------
// Phase 1 / 6 additions (validation, shadow, consensus, generic rules, script inputs)
// ---------------------------------------------------------------------------------------------

export const SPECS_FILE = path.join(ROOT_DIR, 'scripts', 'specs.json');
/** Tracked per-script reading specs; empty when the file is missing or malformed. */
export function loadSpecs(): Record<string, Partial<ScannerConfig>> {
  try { return JSON.parse(fs.readFileSync(SPECS_FILE, 'utf8')); } catch { return {}; }
}

/** Generic derivation rules selectable per scanner (`scanners.<id>.rule`). */
export type GenericRule = 'trailing' | 'oscillator';
export const GENERIC_RULES: readonly GenericRule[] = ['trailing', 'oscillator'];

export interface OosTuneConfig {
  enabled: boolean;
  minTrades: number;
  minProfitFactor: number;
  minPositiveWeeks: number;
}

export interface HistoryConfig {
  /** Use the SQLite candle cache (deep history paged from Delta REST) for validation runs. */
  enabled: boolean;
  /** Days of history kept per symbol×timeframe for walk-forward validation. */
  days: number;
  /** Bars per Delta REST request (Delta serves at most ~4000). */
  chunkBars: number;
  /** Pause between consecutive requests for the same symbol (rate-limit courtesy). */
  delayMs: number;
  /** When > historyBars, warm backtests use this many cached bars instead of the in-memory history (0 = off; live runs always use memory). */
  backtestBars: number;
}

export interface WalkForwardConfig {
  /** Total history evaluated (≤ history.days). */
  days: number;
  trainDays: number;
  testDays: number;
  stepDays: number;
  /** Re-run walk-forward validation automatically after each scheduled re-backtest. */
  autoRun: boolean;
}

export interface ConsensusConfig {
  /** Require `minScanners` distinct scanners to signal the same side on the same symbol×tf within `windowBars` bars before entering. */
  enabled: boolean;
  minScanners: number;
  windowBars: number;
}

export interface ShadowConfig {
  /** Mirror live signals into two in-memory paper variants: `ungated` and `ml-gated` (entries below `minProb` skipped). */
  enabled: boolean;
  minProb: number;
}

export interface ValidationConfig {
  history: HistoryConfig;
  walkForward: WalkForwardConfig;
  consensus: ConsensusConfig;
  shadow: ShadowConfig;
}

export function validateExtendedConfig(c: AppConfig): string[] {
  const errs: string[] = [];
  const o = c.autoTune?.oos;
  if (o && !(o.minTrades >= 1 && o.minProfitFactor >= 0 && o.minPositiveWeeks >= 0)) errs.push('autoTune.oos.minTrades ≥ 1, minProfitFactor ≥ 0, minPositiveWeeks ≥ 0');
  const v = c.validation;
  if (v) {
    const h = v.history;
    if (!(h.days >= 1 && h.days <= 400)) errs.push('validation.history.days must be 1..400');
    if (!(h.chunkBars >= 100 && h.chunkBars <= 4000)) errs.push('validation.history.chunkBars must be 100..4000');
    if (!(h.delayMs >= 0 && h.delayMs <= 10_000)) errs.push('validation.history.delayMs must be 0..10000');
    if (!(h.backtestBars >= 0 && h.backtestBars <= 50_000)) errs.push('validation.history.backtestBars must be 0..50000');
    const w = v.walkForward;
    if (!(w.days >= 2 && w.days <= 400)) errs.push('validation.walkForward.days must be 2..400');
    if (!(w.trainDays >= 1 && w.testDays >= 1 && w.stepDays >= 1 && w.trainDays + w.testDays <= w.days)) errs.push('validation.walkForward: trainDays, testDays, stepDays ≥ 1 and trainDays + testDays ≤ days');
    if (!(v.consensus.minScanners >= 1 && v.consensus.windowBars >= 0)) errs.push('validation.consensus.minScanners ≥ 1, windowBars ≥ 0');
    if (!(v.shadow.minProb >= 0 && v.shadow.minProb < 1)) errs.push('validation.shadow.minProb must be 0..1');
  }
  for (const [id, sc] of Object.entries(c.scanners ?? {})) {
    if (sc?.rule != null && !GENERIC_RULES.includes(sc.rule)) errs.push(`scanners.${id}.rule must be ${GENERIC_RULES.join('|')}`);
    if (sc?.sources != null && (!Array.isArray(sc.sources) || sc.sources.some(x => !['alert', 'alertcondition', 'shape', 'derived', 'label'].includes(x)))) errs.push(`scanners.${id}.sources must list alert|alertcondition|shape|derived|label`);
    if (sc?.sides != null && (typeof sc.sides !== 'object' || Object.values(sc.sides).some(v => !['long', 'short', 'none'].includes(v as string)))) errs.push(`scanners.${id}.sides must map titles to long|short|none`);
    if (sc?.reader != null && ![1, 2, 3, 4].includes(sc.reader as number)) errs.push(`scanners.${id}.reader must be 1, 2, 3 or 4`);
    if(sc?.reader===3&&!willyNativeReady(id))errs.push(`scanners.${id}: reader 3 requires a validated Willy adapter or non-trading role`);
    if(sc?.reader===3&&(sc.invert||sc.rule))errs.push(`scanners.${id}: native reader cannot invert or substitute a derived rule`);
    const readerError=readerContractError(id,sc?.reader,sc?.sides);if(readerError)errs.push(`scanners.${id}: ${readerError}`);
    const styleError=labelStyleContractError(sc?.reader,sc?.labelStyles);if(styleError)errs.push(`scanners.${id}: ${styleError}`);
    if (sc?.trendGateTfs != null && (!Array.isArray(sc.trendGateTfs) || sc.trendGateTfs.some(tf => !(tf in TF_SECONDS)))) errs.push(`scanners.${id}.trendGateTfs must list known timeframes`);
    if (sc?.invertTfs != null && (!Array.isArray(sc.invertTfs) || sc.invertTfs.some(tf => !(tf in TF_SECONDS)))) errs.push(`scanners.${id}.invertTfs must list known timeframes`);
    if (sc?.invertTfs?.length && sc.reader === 3) errs.push(`scanners.${id}: native reader cannot invert`);
    if (sc?.timezone != null) { try { new Intl.DateTimeFormat('en-US', { timeZone: sc.timezone }); } catch { errs.push(`scanners.${id}.timezone is not an IANA timezone`); } }
    if (sc?.inputs != null && (typeof sc.inputs !== 'object' || Array.isArray(sc.inputs) || Object.values(sc.inputs).some(x => !['number', 'string', 'boolean'].includes(typeof x)))) errs.push(`scanners.${id}.inputs must map names to number|string|boolean`);
  }
  return errs;
}
