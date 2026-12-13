/** Authoritative scanner allocation shared by execution, incubator and fleet accounting.
 * An explicit empty pair list means no allocation. Legacy symbols expand only over that
 * scanner's timeframes (or the configured fallback), never the incubator screening frame.
 * The rule lives in shared/ so the dashboard's chart reads the same cells. */
export { scannerPairs } from '../../../shared/scannerAllocation.ts';
