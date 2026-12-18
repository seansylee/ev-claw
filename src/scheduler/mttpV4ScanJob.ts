/**
 * MTTP v4.0 live (paper) scan job — spec section 13's event loop, wired
 * against the pure decision modules under src/trading/mttp/. Deliberately
 * split in two:
 *   - `runMttpV4ScanTick` fetches real equity/option data (Robinhood) and
 *     is the only impure entrypoint — NOT unit tested directly.
 *   - `processSymbolDirectionTick` takes already-fetched bars/quotes and
 *     does all DB + decision-module wiring — fully unit testable with a
 *     temp DB and a fake ExecutionAdapter (see mttpV4ScanJob.test.ts).
 *
 * KNOWN GAP, deliberately flagged rather than silently worked around:
 * RVOL (gates S8/entry-RVOL) needs 20 prior sessions' same-interval volume
 * history, which no historical-volume store exists for yet. `rvol5m`/
 * `rvol1m` are always undefined in the live entrypoint below, so those
 * gates will always correctly fail, meaning this engine will log full gate
 * audit trails and NO_TRADE every tick until a volume-history store is
 * built — a safe default, not a bug.
 *
 * T1_COMBINED is the only trigger imported here — never anything under
 * entryTriggers/research/.
 */
import { config } from "../config.js";
import { ema, rsi, atr, sessionVwap } from "../trading/indicators.js";
import { evaluateTrendGates } from "../trading/mttp/trendGates.js";
import { evaluateGlobalGates, allGlobalGatesPass } from "../trading/mttp/globalGates.js";
import { advance, type PullbackMachineState, type BarContext } from "../trading/mttp/pullbackStateMachine.js";
import { advanceConfirmation, type ConfirmationState } from "../trading/mttp/entryTriggers/t1Combined.js";
import { selectContract } from "../trading/mttp/optionSelector.js";
import { computeSizing, dailyLimitsOk, computeRemainingDailyRisk } from "../trading/mttp/riskManager.js";
import { shouldCancelEntry, attemptPaperFill } from "../trading/mttp/orderLifecycle.js";
import { evaluateExit } from "../trading/mttp/exitEvaluator.js";
import { isExchangeHoliday, getEarlyCloseEt, nextRegularTradingSessionDate } from "../trading/mttp/exchangeCalendar.js";
import { getActiveEventBlackout } from "../trading/mttp/eventCalendar.js";
import { fetchAllTimeframes } from "../trading/mttp/equityData.js";
import { todayMarketOpenUtc, todayEtDateString, isMarketHours } from "../trading/marketClock.js";
import { fetchAccountEquity } from "../trading/robinhoodAccount.js";
import { createLiveExecutionAdapter, type ExecutionAdapter } from "../trading/mttp/executionAdapter.js";
import type { Bar } from "../trading/types.js";
import type { Direction, EntryCandidate, MttpSymbol, OptionContract } from "../trading/mttp/types.js";
import {
  getCurrentSetup,
  createScanningSetup,
  updateSetup,
  hasAnyOrderOrPosition,
  hasAnyOtherOrderOrPosition,
  type MttpSetupRow,
} from "../db/repositories/mttpSetups.js";
import { createPendingPosition, getOpenPosition, recordEntryFill, cancelEntry, latchExit, closePosition } from "../db/repositories/mttpPositions.js";
import { freezeStartingEquityIfAbsent, getLedger, incrementFilledEntries, applyClosedTrade } from "../db/repositories/mttpRiskLedger.js";
import { logEvent } from "../db/repositories/mttpJournal.js";

const SYMBOLS: MttpSymbol[] = ["SPY", "QQQ"];
const DIRECTIONS: Direction[] = [1, -1];

function rowToPullbackState(row: MttpSetupRow): PullbackMachineState {
  return {
    state: row.state,
    pullbackHigh: row.pullback_high ?? undefined,
    pullbackLow: row.pullback_low ?? undefined,
    pullbackBarCount: row.pullback_bar_count ?? undefined,
    pullbackVolumeSum: row.pullback_volume_sum ?? undefined,
    pullbackVolumeRatio: row.pullback_volume_ratio ?? undefined,
    pullbackStartTime: row.pullback_start_time ?? undefined,
    pullbackEndTime: row.pullback_end_time ?? undefined,
    counterEmaSeen: Boolean(row.counter_ema_seen),
    prePullbackMeanVolume: row.pre_pullback_mean_volume ?? undefined,
  };
}

function pullbackStatePatch(state: PullbackMachineState) {
  return {
    state: state.state,
    pullback_high: state.pullbackHigh ?? null,
    pullback_low: state.pullbackLow ?? null,
    pullback_bar_count: state.pullbackBarCount ?? null,
    pullback_volume_sum: state.pullbackVolumeSum ?? null,
    pullback_volume_ratio: state.pullbackVolumeRatio ?? null,
    pullback_start_time: state.pullbackStartTime ?? null,
    pullback_end_time: state.pullbackEndTime ?? null,
    counter_ema_seen: state.counterEmaSeen ? 1 : 0,
    pre_pullback_mean_volume: state.prePullbackMeanVolume ?? null,
  };
}

function rowToConfirmationState(row: MttpSetupRow): ConfirmationState {
  return {
    pullbackHigh: row.pullback_high as number,
    pullbackLow: row.pullback_low as number,
    confirmationBarIndex: row.confirmation_bar_index ?? 0,
    emaCrossSeen: Boolean(row.ema_cross_seen),
    rsiCrossSeen: Boolean(row.rsi_cross_seen),
  };
}

function compute1mBarContext(direction: Direction, bars1m: Bar[], bars5m: Bar[], globalAndTrendGatesPass: boolean): BarContext | undefined {
  if (bars1m.length < 2) return undefined;
  const closes = bars1m.map((b) => b.close);
  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const vwap1m = sessionVwap(bars1m);
  const i = bars1m.length - 1;

  const ema21_5m = ema(bars5m.map((b) => b.close), 21);
  const j = bars5m.length - 1;

  const priorWindow = i >= 3 ? bars1m.slice(i - 3, i) : undefined;
  const prePullbackMeanVolume = priorWindow ? priorWindow.reduce((s, b) => s + b.volume, 0) / 3 : undefined;

  return {
    direction,
    globalAndTrendGatesPass,
    barTime: bars1m[i].time,
    prevClose: bars1m[i - 1]?.close,
    prevEma9: ema9[i - 1],
    closeNow: bars1m[i].close,
    ema9Now: ema9[i],
    ema21Now: ema21[i],
    highNow: bars1m[i].high,
    lowNow: bars1m[i].low,
    volumeNow: bars1m[i].volume,
    vwapNow: vwap1m[i],
    ema21_5mNow: j >= 0 ? ema21_5m[j] : undefined,
    prePullbackMeanVolume,
  };
}

function computeConfirmationContext(symbol: MttpSymbol, direction: Direction, setupId: string, gatesPass: boolean, bars1m: Bar[], bars5m: Bar[], rvol1m: number | undefined) {
  const closes = bars1m.map((b) => b.close);
  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const rsi14 = rsi(closes, 14);
  const atr14 = atr(bars1m, 14);
  const vwap1m = sessionVwap(bars1m);
  const i = bars1m.length - 1;
  const ema21_5m = ema(bars5m.map((b) => b.close), 21);
  const j = bars5m.length - 1;

  return {
    symbol,
    direction,
    setupId,
    globalGatesPass: gatesPass,
    barTime: bars1m[i].time,
    prevEma9: ema9[i - 1],
    prevEma21: ema21[i - 1],
    prevRsi: rsi14[i - 1],
    ema9: ema9[i],
    ema21: ema21[i],
    rsi: rsi14[i],
    close: bars1m[i].close,
    open: bars1m[i].open,
    high: bars1m[i].high,
    low: bars1m[i].low,
    atr1m: atr14[i],
    rvol1m,
    ema21_5mNow: j >= 0 ? ema21_5m[j] : undefined,
    vwapNow: vwap1m[i],
  };
}

export interface SymbolDirectionTickInputs {
  symbol: MttpSymbol;
  direction: Direction;
  now: Date;
  sessionDate: string;
  regularCloseEt: string;
  bars30m: Bar[];
  bars15m: Bar[];
  bars5m: Bar[];
  bars1m: Bar[];
  rvol5m: number | undefined;
  rvol1m: number | undefined;
  underlyingMid: number | undefined;
  E0: number;
  /** Real-time broker-confirmed buying power — defaults to unlimited (Infinity) when not supplied, e.g. in tests that aren't exercising the sizing bound. */
  availableBuyingPower?: number;
  /**
   * False (the default) = SIGNAL-ONLY: evaluate everything and journal the
   * candidate, but never open a position. See config.mttpV4SizingEnabled for
   * why this is the default.
   */
  sizingEnabled?: boolean;
  operatorHalted?: boolean;
  dataValid?: boolean;
}

/** One (symbol, direction) instance's full tick — the unit this module's tests drive directly. */
export async function processSymbolDirectionTick(inputs: SymbolDirectionTickInputs, adapter: ExecutionAdapter): Promise<void> {
  const { symbol, direction, now, sessionDate } = inputs;
  freezeStartingEquityIfAbsent(sessionDate, inputs.E0);
  const ledger = getLedger(sessionDate)!;

  const row = getCurrentSetup(symbol, direction, sessionDate) ?? createScanningSetup(symbol, direction, sessionDate);

  const trendResult = evaluateTrendGates(direction, inputs.bars30m, inputs.bars15m, inputs.bars5m, inputs.bars1m, inputs.rvol5m, now.toISOString());
  const globalGates = evaluateGlobalGates({
    now,
    regularCloseEt: inputs.regularCloseEt,
    bars1m: inputs.bars1m,
    bars5m: inputs.bars5m,
    candidateRegime: trendResult.regime,
    // Excludes THIS row's own id: once a setup is itself the pending
    // order/position, hasAnyOrderOrPosition would always be true because
    // of it, self-cancelling immediately — the lock is meant to block
    // OTHER setups from arming/entering, not a setup's own continuation.
    hasAnyOrderOrPosition: hasAnyOtherOrderOrPosition(sessionDate, row.id),
    hasUnresolvedBrokerDiscrepancy: false,
    filledEntriesToday: ledger.filled_entries_count,
    consecutiveNetLosses: ledger.consecutive_net_losses,
    operatorHalted: inputs.operatorHalted ?? false,
    dataValid: inputs.dataValid ?? true,
  });
  const gatesPass = allGlobalGatesPass(globalGates) && dailyLimitsOk(inputs.E0, ledger.realized_net, ledger.filled_entries_count, ledger.consecutive_net_losses);

  for (const g of [...trendResult.gates]) {
    logEvent({ sessionDate, eventType: "GATE_EVAL", symbol, direction, payload: g });
  }
  for (const g of globalGates) {
    logEvent({ sessionDate, eventType: "GATE_EVAL", symbol, direction, payload: g });
  }

  if (row.state === "ENTRY_PENDING" || row.state === "POSITION_OPEN" || row.state === "EXIT_PENDING") {
    await processOrderLifecycle(row, inputs, gatesPass, ledger, adapter);
    return;
  }

  if (row.state === "AWAITING_CONFIRMATION") {
    const confirmState = rowToConfirmationState(row);
    const ctx = computeConfirmationContext(symbol, direction, row.setup_id as string, gatesPass, inputs.bars1m, inputs.bars5m, inputs.rvol1m);
    const result = advanceConfirmation(confirmState, ctx);

    if (result.outcome === "INVALIDATED") {
      logEvent({ sessionDate, eventType: "REJECTED", symbol, direction, setupId: row.setup_id ?? undefined, payload: { reason: result.reason } });
      updateSetup(row.id, { state: "INVALIDATED" });
      return;
    }
    if (result.outcome === "WAITING") {
      updateSetup(row.id, {
        confirmation_bar_index: result.next.confirmationBarIndex,
        ema_cross_seen: result.next.emaCrossSeen ? 1 : 0,
        rsi_cross_seen: result.next.rsiCrossSeen ? 1 : 0,
      });
      return;
    }

    // CANDIDATE
    logEvent({ sessionDate, eventType: "CANDIDATE_EMITTED", symbol, direction, setupId: row.setup_id ?? undefined, payload: result.candidate });

    if (!inputs.sizingEnabled) {
      consumeCandidateSignalOnly(row, result.candidate, sessionDate);
      return;
    }
    await submitEntry(row, result.candidate, inputs, adapter);
    return;
  }

  // SCANNING / TREND_CONFIRMED / PULLBACK_TRACKING / CLOSED / INVALIDATED
  const barCtx = compute1mBarContext(direction, inputs.bars1m, inputs.bars5m, gatesPass);
  if (!barCtx) return;

  const canArm = !hasAnyOrderOrPosition(sessionDate);
  const priorState = row.state === "CLOSED" || row.state === "INVALIDATED" ? ({ state: "SCANNING" } as PullbackMachineState) : rowToPullbackState(row);
  const next = advance(priorState, canArm, barCtx);

  if (next.state === "PULLBACK_TRACKING" && priorState.state === "TREND_CONFIRMED") {
    const setupId = `${sessionDate}|${symbol}|${direction}|${next.pullbackStartTime}`;
    updateSetup(row.id, { setup_id: setupId, trigger_id: "T1_COMBINED", ...pullbackStatePatch(next) });
  } else if (next.state === "AWAITING_CONFIRMATION") {
    updateSetup(row.id, { ...pullbackStatePatch(next), confirmation_bar_index: 0, ema_cross_seen: 0, rsi_cross_seen: 0 });
  } else {
    updateSetup(row.id, pullbackStatePatch(next));
  }
}

/**
 * Signal-only disposition of a qualifying candidate (the default — see
 * config.mttpV4SizingEnabled). The setup is CONSUMED rather than submitted,
 * matching the spec's own rule that a successful setup is consumed immediately
 * even when no option can be bought. The candidate is journalled either way, so
 * the audit trail is identical to a sizing run right up to the order decision —
 * which is the whole point: it measures the edge without risking capital.
 */
export function consumeCandidateSignalOnly(row: MttpSetupRow, candidate: EntryCandidate, sessionDate: string): void {
  logEvent({
    sessionDate,
    eventType: "SIGNAL_ONLY_CONSUMED",
    symbol: candidate.symbol,
    direction: candidate.direction,
    setupId: row.setup_id ?? undefined,
    payload: { reason: "SIZING_DISABLED", candidate },
  });
  updateSetup(row.id, { state: "CLOSED" });
}

export async function submitEntry(row: MttpSetupRow, candidate: EntryCandidate, inputs: SymbolDirectionTickInputs, adapter: ExecutionAdapter): Promise<void> {
  const expiration = nextRegularTradingSessionDate(inputs.sessionDate);
  const type = inputs.direction === 1 ? "CALL" : "PUT";
  const contracts: OptionContract[] = await adapter.fetchContracts(inputs.symbol, type, expiration);

  const underlyingMid = inputs.underlyingMid ?? (await adapter.quotes.getUnderlyingMid(inputs.symbol));
  if (underlyingMid === undefined) {
    updateSetup(row.id, { state: "INVALIDATED" });
    return;
  }

  const selected = selectContract(contracts, { type, underlyingMid, now: inputs.now });
  if (!selected) {
    updateSetup(row.id, { state: "INVALIDATED" });
    logEvent({ sessionDate: inputs.sessionDate, eventType: "REJECTED", symbol: inputs.symbol, direction: inputs.direction, payload: { reason: "NO_ELIGIBLE_CONTRACT" } });
    return;
  }

  const ledger = getLedger(inputs.sessionDate)!;
  // Planned loss from the stop that actually fires first (the technical stop),
  // translated from underlying dollars into premium dollars via delta.
  const stopDistance = Math.abs(candidate.signalClose - candidate.technicalStop);
  const plannedLossPerContract = stopDistance * Math.abs(selected.delta) * 100;
  const sizing = computeSizing({
    E0: inputs.E0,
    ask: selected.ask,
    feeIn: 0,
    feeOut: 0,
    availableBuyingPower: inputs.availableBuyingPower ?? Infinity,
    displayedAskSize: selected.askSize,
    remainingDailyRisk: computeRemainingDailyRisk(inputs.E0, ledger.realized_net),
    plannedLossPerContract,
  });
  if (sizing.quantity < 1) {
    updateSetup(row.id, { state: "INVALIDATED" });
    logEvent({ sessionDate: inputs.sessionDate, eventType: "REJECTED", symbol: inputs.symbol, direction: inputs.direction, payload: { reason: "INSUFFICIENT_RISK_CAPACITY" } });
    return;
  }

  createPendingPosition({
    setupId: row.setup_id as string,
    symbol: inputs.symbol,
    direction: inputs.direction,
    contractId: selected.contractId,
    optionType: selected.type,
    strike: selected.strike,
    expiration: selected.expiration,
    delta: selected.delta,
    entryLimitPrice: selected.ask,
    technicalStop: candidate.technicalStop,
    signalAtr: candidate.signalAtr,
  });
  updateSetup(row.id, { state: "ENTRY_PENDING", signal_close: candidate.signalClose, signal_atr: candidate.signalAtr, signal_timestamp: candidate.signalTimestamp, entry_boundary: candidate.entryBoundary, technical_stop: candidate.technicalStop });
}

async function processOrderLifecycle(row: MttpSetupRow, inputs: SymbolDirectionTickInputs, gatesPass: boolean, ledger: NonNullable<ReturnType<typeof getLedger>>, adapter: ExecutionAdapter): Promise<void> {
  const position = getOpenPosition(row.setup_id as string);
  if (!position) return;

  if (row.state === "ENTRY_PENDING") {
    const cancelReason = shouldCancelEntry({
      submittedAtMs: position.entry_submitted_at as number,
      nowMs: inputs.now.getTime(),
      direction: inputs.direction,
      entryBoundary: row.entry_boundary as number,
      technicalStop: row.technical_stop as number,
      signalAtr: row.signal_atr as number,
      underlyingMid: inputs.underlyingMid,
      vwapNow: sessionVwap(inputs.bars1m).at(-1),
      globalGatesPass: gatesPass,
      entryWindowOpen: true, // G1 already folded into gatesPass
      riskHalted: inputs.operatorHalted ?? false,
      dataStale: !(inputs.dataValid ?? true),
    });

    if (cancelReason) {
      cancelEntry(position.id);
      updateSetup(row.id, { state: "INVALIDATED" });
      logEvent({ sessionDate: inputs.sessionDate, eventType: "ORDER_TIMEOUT", symbol: inputs.symbol, direction: inputs.direction, setupId: row.setup_id ?? undefined, payload: { cancelReason } });
      return;
    }

    const quote = await adapter.quotes.getOptionQuote(position.contract_id);
    const fill = attemptPaperFill({ limit: position.entry_limit_price as number, observedAsk: quote?.ask, displayedAskSize: quote?.askSize ?? 0, remainingQuantity: 1 });
    if (fill.filled) {
      recordEntryFill(position.id, fill.fillPrice as number, fill.fillQuantity as number, inputs.now.getTime());
      incrementFilledEntries(inputs.sessionDate);
      updateSetup(row.id, { state: "POSITION_OPEN" });
      logEvent({ sessionDate: inputs.sessionDate, eventType: "FILL", symbol: inputs.symbol, direction: inputs.direction, setupId: row.setup_id ?? undefined, payload: fill });
    }
    return;
  }

  // POSITION_OPEN or EXIT_PENDING
  const quote = await adapter.quotes.getOptionQuote(position.contract_id);
  const dailyBudget = computeRemainingDailyRisk(inputs.E0, ledger.realized_net);
  const activeEvent = getActiveEventBlackout(inputs.now, 15);
  const vwap1m = sessionVwap(inputs.bars1m);
  const bars5m = inputs.bars5m;
  const vwapAt5mBoundary = bars5m.length > 0 ? vwap1m.at(-1) : undefined;

  const exitReason = evaluateExit({
    dailyLossExceeded: dailyBudget <= 0,
    nowMs: inputs.now.getTime(),
    sessionExitDeadlineMs: todayMarketOpenUtc(inputs.now).getTime() + 6.5 * 60 * 60 * 1000 - 15 * 60 * 1000,
    eventBlackoutActive: activeEvent !== undefined,
    bid: quote?.bid,
    entryFillPrice: position.entry_fill_price as number,
    direction: inputs.direction,
    underlyingMid: inputs.underlyingMid,
    pullbackHigh: row.pullback_high as number,
    pullbackLow: row.pullback_low as number,
    signalAtr: row.signal_atr as number,
    latestCompleted5mClose: bars5m.at(-1)?.close,
    vwapAtThatBoundary: vwapAt5mBoundary,
    firstFillTimeMs: position.entry_filled_at as number,
  });

  if (exitReason && row.state === "POSITION_OPEN") {
    latchExit(position.id, exitReason);
    updateSetup(row.id, { state: "EXIT_PENDING" });
  }

  if (row.state === "EXIT_PENDING" || exitReason) {
    if (quote?.bid !== undefined && quote.bid > 0) {
      const entryPrice = position.entry_fill_price as number;
      const pnl = (quote.bid - entryPrice) * 100 * (position.entry_fill_quantity ?? 1);
      closePosition(position.id, quote.bid, inputs.now.getTime(), pnl);
      applyClosedTrade(inputs.sessionDate, pnl);
      updateSetup(row.id, { state: "CLOSED" });
      logEvent({ sessionDate: inputs.sessionDate, eventType: "EXIT", symbol: inputs.symbol, direction: inputs.direction, setupId: row.setup_id ?? undefined, payload: { exitReason, fillPrice: quote.bid, pnl } });
    }
  }
}

/**
 * The live, impure entrypoint — fetches real data for both symbols/directions
 * and drives processSymbolDirectionTick. Not unit tested directly. E0 is
 * frozen once per session (mttpRiskLedger.freezeStartingEquityIfAbsent is
 * itself idempotent), so re-fetching account equity every tick is wasted
 * but harmless — it's only ever actually used on the session's first tick.
 */
export async function runMttpV4ScanTick(adapter: ExecutionAdapter): Promise<void> {
  const now = adapter.clock.now();
  const sessionDate = todayEtDateString(now);
  if (isExchangeHoliday(sessionDate)) return;
  const regularCloseEt = getEarlyCloseEt(sessionDate) ?? "16:00";
  const todayOpenIso = todayMarketOpenUtc(now).toISOString();

  const account = await fetchAccountEquity();
  if (!account) {
    console.warn("[mttp-v4] could not fetch account equity/buying power this tick — skipping (entries stay blocked, existing positions still protected on the next successful tick)");
    return;
  }

  for (const symbol of SYMBOLS) {
    const bars = await fetchAllTimeframes(symbol, todayOpenIso, now);
    const underlyingMid = await adapter.quotes.getUnderlyingMid(symbol);
    for (const direction of DIRECTIONS) {
      await processSymbolDirectionTick(
        {
          symbol,
          direction,
          now,
          sessionDate,
          regularCloseEt,
          bars30m: bars.bars30m,
          bars15m: bars.bars15m,
          bars5m: bars.bars5m,
          bars1m: bars.bars1m,
          rvol5m: undefined, // see file header — no volume-history store yet
          rvol1m: undefined,
          underlyingMid,
          E0: account.equity,
          availableBuyingPower: account.buyingPower,
          sizingEnabled: config.mttpV4SizingEnabled,
        },
        adapter
      );
    }
  }
}

const POLL_INTERVAL_MS = 5_000;

/**
 * Starts the engine's single fast-poll loop (not the generic scheduled_jobs
 * cron) — resolves the scheduling-architecture question from planning:
 * finalized-1m-bar detection, the 30s entry timeout, and exit monitoring
 * all need sub-30s granularity, so one tight interval serves all three
 * rather than splitting across two schedules. Each tick is a no-op skip
 * outside market hours. Returns a stop function.
 */
export function startMttpV4Engine(): () => void {
  const adapter = createLiveExecutionAdapter();
  const timer = setInterval(() => {
    if (!isMarketHours(adapter.clock.now())) return;
    runMttpV4ScanTick(adapter).catch((err) => console.error("[mttp-v4] scan tick failed:", err));
  }, POLL_INTERVAL_MS);
  console.log(`[mttp-v4] engine started (polling every ${POLL_INTERVAL_MS / 1000}s during market hours)`);
  return () => clearInterval(timer);
}
