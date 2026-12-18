/**
 * MTTP v4.0 spec section 6 (session/no-trade gates) + section 7.1's global
 * portfolio lock. These gate SETUP PROGRESSION and invalidate an unfilled
 * setup when they fail — checked on every finalized minute and immediately
 * before order submission.
 *
 * Deliberately OUT OF SCOPE here, deferred to riskManager.ts (M7) because
 * they need E0/realized-equity math this module has no access to: the
 * dollar-based daily-loss threshold (0.75% of E0) and "positive cash and
 * risk capacity". The countable parts of item 6 (filled-entry cap,
 * consecutive-loss cap) ARE implemented here since they're plain counts.
 * "No operator halt" (item 7) is a stub hook (`operatorHalted`) — there is
 * no kill-switch UI anywhere in ev-claw yet; wiring one is a separate task.
 */
import { chopCount, sessionVwap, atr } from "../indicators.js";
import { getActiveEventBlackout } from "./eventCalendar.js";
import type { Bar } from "../types.js";
import type { GateResult, Regime } from "./types.js";

const MAX_FILLED_ENTRIES_PER_DAY = 3;
const MAX_CONSECUTIVE_NET_LOSSES = 2;
const ENTRY_WINDOW_START_MIN = 10 * 60; // 10:00 ET
const ENTRY_WINDOW_END_MIN = 11 * 60 + 30; // 11:30 ET, exclusive
const FORCE_EXIT_BUFFER_MIN = 15; // force-exit deadline = close - 15 min
const MIN_MINUTES_BEFORE_FORCE_EXIT_FOR_ENTRY = 15; // section 6 item 1's own extra 15 min

function etMinutesSinceMidnight(date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return (get("hour") % 24) * 60 + get("minute");
}

function parseHhMm(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export interface GlobalGateInputs {
  now: Date;
  /** "HH:MM" ET regular-session close for today (16:00, or an early-close time from exchangeCalendar). */
  regularCloseEt: string;
  /** Oldest-first, finalized 1m bars for the current session (for the chop + 1m-VWAP-extension checks). */
  bars1m: Bar[];
  /** Oldest-first, finalized 5m bars for the current session (for the 5m ATR used in the extension check). */
  bars5m: Bar[];
  /** The candidate direction's regime from trendGates — must be BULLISH or BEARISH (not NEUTRAL) for gate G2. */
  candidateRegime: Regime;
  hasAnyOrderOrPosition: boolean;
  hasUnresolvedBrokerDiscrepancy: boolean;
  filledEntriesToday: number;
  consecutiveNetLosses: number;
  operatorHalted?: boolean;
  dataValid: boolean;
}

export function evaluateGlobalGates(inputs: GlobalGateInputs): GateResult[] {
  const timestamp = inputs.now.toISOString();
  const gates: GateResult[] = [];
  const push = (id: string, passed: boolean, observed: number | boolean | undefined, operator: string, threshold: number | boolean | undefined) =>
    gates.push({ id, timeframe: "session", passed, observed, operator, threshold, timestamp });

  const nowMin = etMinutesSinceMidnight(inputs.now);
  const closeMin = parseHhMm(inputs.regularCloseEt);
  const forceExitDeadlineMin = closeMin - FORCE_EXIT_BUFFER_MIN;
  const inEntryWindow = nowMin >= ENTRY_WINDOW_START_MIN && nowMin < ENTRY_WINDOW_END_MIN;
  const enoughRunwayBeforeForceExit = nowMin <= forceExitDeadlineMin - MIN_MINUTES_BEFORE_FORCE_EXIT_FOR_ENTRY;
  push("G1_ENTRY_WINDOW", inEntryWindow && enoughRunwayBeforeForceExit, nowMin, "10:00<=t<11:30 and >=15min before force-exit", undefined);

  push("G2_TREND_GATES_PASS", inputs.candidateRegime === "BULLISH" || inputs.candidateRegime === "BEARISH", inputs.candidateRegime === "BULLISH", "regime is directional", true);

  const vwap1m = sessionVwap(inputs.bars1m);
  const chop = chopCount(inputs.bars1m, vwap1m, 30);
  push("G3_CHOP", chop !== undefined && chop < 3, chop, "chopCount<3", 3);

  const lastClose1m = inputs.bars1m[inputs.bars1m.length - 1]?.close;
  const lastVwap1m = vwap1m[vwap1m.length - 1];
  const atr5m = atr(inputs.bars5m, 14);
  const lastAtr5m = atr5m[atr5m.length - 1];
  let extensionOk = false;
  let distance: number | undefined;
  if (lastClose1m !== undefined && lastVwap1m !== undefined && lastAtr5m !== undefined) {
    distance = Math.abs(lastClose1m - lastVwap1m);
    const onTrendSide =
      inputs.candidateRegime === "BULLISH" ? lastClose1m > lastVwap1m : inputs.candidateRegime === "BEARISH" ? lastClose1m < lastVwap1m : false;
    extensionOk = onTrendSide && distance <= 2.0 * lastAtr5m;
  }
  push("G4_VWAP_EXTENSION", extensionOk, distance, "on trend side of 1m VWAP and <=2.0*5mATR", lastAtr5m !== undefined ? 2.0 * lastAtr5m : undefined);

  const activeEvent = getActiveEventBlackout(inputs.now, 15);
  push("G5_EVENT_BLACKOUT", activeEvent === undefined, activeEvent !== undefined, "no release within +/-15min", false);

  const portfolioLockClear = !inputs.hasAnyOrderOrPosition && !inputs.hasUnresolvedBrokerDiscrepancy;
  const dailyLimitsOk = inputs.filledEntriesToday < MAX_FILLED_ENTRIES_PER_DAY && inputs.consecutiveNetLosses < MAX_CONSECUTIVE_NET_LOSSES;
  push("G6_PORTFOLIO_AND_DAILY_LIMITS", portfolioLockClear && dailyLimitsOk, inputs.filledEntriesToday, "no lock/discrepancy and under daily limits", MAX_FILLED_ENTRIES_PER_DAY);

  const operatorOk = !inputs.operatorHalted;
  push("G7_DATA_AND_OPERATOR", inputs.dataValid && operatorOk, inputs.dataValid, "data valid and no operator halt", true);

  return gates;
}

export function allGlobalGatesPass(gates: GateResult[]): boolean {
  return gates.every((g) => g.passed);
}
