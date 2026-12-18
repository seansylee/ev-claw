/** Shared types for the MTTP v4.0 engine (spec sections 1, 5, 7, 8.6, 9, 12). */

export type MttpSymbol = "SPY" | "QQQ";

/** +1 = call/bullish, -1 = put/bearish (spec section 5). */
export type Direction = 1 | -1;

export type Regime = "BULLISH" | "BEARISH" | "NEUTRAL";

/** Spec section 7: the pullback state machine's states. */
export type SetupState =
  | "SCANNING"
  | "TREND_CONFIRMED"
  | "PULLBACK_TRACKING"
  | "AWAITING_CONFIRMATION"
  | "ENTRY_CANDIDATE"
  | "ENTRY_PENDING"
  | "POSITION_OPEN"
  | "EXIT_PENDING"
  | "CLOSED"
  | "INVALIDATED";

/** The only trigger ever reachable from the live path (spec section 8.4). Other IDs are backtest-only. */
export type TriggerId = "T1_COMBINED" | "T1_PRICE_ONLY" | "T2_EMA_RECLAIM" | "T3_EMA_CROSS" | "T4_VWAP_REJECTION";

/** Spec section 14: full audit trail for one gate evaluation. */
export interface GateResult {
  id: string;
  passed: boolean;
  observed: number | boolean | undefined;
  operator: string;
  threshold: number | boolean | undefined;
  timeframe: string;
  timestamp: string;
}

/** Spec section 5: result of evaluating all 18 trend gates for one (symbol, direction). */
export interface TrendScanResult {
  regime: Regime;
  gates: GateResult[];
  passedCount: number;
  totalCount: number;
}

/** Spec section 7: a frozen pullback range. */
export interface FrozenPullback {
  high: number;
  low: number;
  barCount: number;
  startTime: string;
  endTime: string;
  volumeRatio: number;
}

/**
 * Spec section 8.6: the common, immutable signal-to-order shape every
 * trigger emits. `entryBoundary` is PBH/PBL for the default and
 * T1_PRICE_ONLY/T4; for T2/T3 it's the signal-time EMA9 (frozen at emission).
 */
export interface EntryCandidate {
  triggerId: TriggerId;
  setupId: string;
  symbol: MttpSymbol;
  direction: Direction;
  signalTimestamp: string;
  signalClose: number;
  signalAtr: number;
  entryBoundary: number;
  pullbackHigh: number;
  pullbackLow: number;
  technicalStop: number;
}

/** Spec section 9: a qualifying option contract at selection time. */
export interface OptionContract {
  contractId: string;
  symbol: MttpSymbol;
  type: "CALL" | "PUT";
  strike: number;
  expiration: string; // YYYY-MM-DD
  delta: number;
  bid: number;
  ask: number;
  askSize: number;
  multiplier: 100;
  quoteTimestamp: string;
}

/** Spec section 12: the 8-priority exit ladder, in priority order. */
export type ExitReason =
  | "DAILY_RISK_STOP"
  | "SESSION_EXIT"
  | "EVENT_EXIT"
  | "PREMIUM_STOP"
  | "TECHNICAL_STOP"
  | "VWAP_STOP"
  | "TIME_STOP"
  | "TAKE_PROFIT";

export const EXIT_REASON_PRIORITY: readonly ExitReason[] = [
  "DAILY_RISK_STOP",
  "SESSION_EXIT",
  "EVENT_EXIT",
  "PREMIUM_STOP",
  "TECHNICAL_STOP",
  "VWAP_STOP",
  "TIME_STOP",
  "TAKE_PROFIT",
];

/** Spec section 14's recommended reason codes for rejected/no-trade logging. */
export type ReasonCode =
  | "OUTSIDE_WINDOW"
  | "MISSING_DATA"
  | "STALE_QUOTE"
  | "TREND_GATE_FAILED"
  | "CHOP"
  | "VWAP_EXTENSION"
  | "EVENT_BLACKOUT"
  | "PULLBACK_EXPIRED"
  | "PULLBACK_BOUNDARY_VIOLATION"
  | "CONFIRMATION_EXPIRED"
  | "NO_ELIGIBLE_CONTRACT"
  | "INSUFFICIENT_RISK_CAPACITY"
  | "PORTFOLIO_BUSY"
  | "DAILY_LIMIT"
  | "LOST_ARBITRATION"
  | "ORDER_TIMEOUT"
  | "RECONCILIATION_FAILURE";
