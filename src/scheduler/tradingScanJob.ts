/**
 * The MTTP playbook scan job. Deterministic end to end — no model call
 * anywhere in the decide-or-execute path (see trading/mttpStrategy.ts for
 * why). Wired into the scheduler as job_type 'trading_scan' (runner.ts),
 * ticking frequently; most ticks are a cheap no-op (outside market hours,
 * outside the entry window, limits reached, or no setup found).
 *
 * NOT verified against a live open position — get_equity_positions'
 * output shape for an open SPY position has not been exercised (the
 * account is flat). shares_available_for_sells IS confirmed as the real
 * field name (referenced directly in place_equity_order's own schema
 * description), but the exit path overall should be watched closely the
 * first time a real position is actually open.
 */
import { closePosition, getTradesToday, getTradingState, incrementTradesToday, openPosition, type TradingStateRow } from "../db/repositories/tradingState.js";
import { callRobinhoodTool } from "../integrations/robinhood/mcpClient.js";
import { checkDailyLossLimit, resolveAgenticAccountNumber } from "../integrations/robinhood/tradingGuard.js";
import { notifyOwner } from "../discord/notify.js";
import { config } from "../config.js";
import { isEntryWindow, isMarketHours, isPastFlatTime, todayEtDateString } from "../trading/marketClock.js";
import { evaluateCallEntry, evaluateExit, type ExitReason } from "../trading/mttpStrategy.js";
import { fetch5mBars, fetchAllTimeframes } from "../trading/robinhoodMarketData.js";

const POSITION_DOLLAR_AMOUNT = "300.00"; // Mode A: $300 max position size per the playbook
const MAX_TRADES_PER_DAY = 3;

export interface ScanResult {
  status: "skipped" | "success" | "failure";
  summary: string;
}

export async function runTradingScan(now: Date = new Date()): Promise<ScanResult> {
  if (!config.autoTradingEnabled) {
    return { status: "skipped", summary: "auto trading disabled" };
  }
  if (!isMarketHours(now)) {
    return { status: "skipped", summary: "outside market hours" };
  }

  const state = getTradingState();
  if (state.position_open) {
    return handleOpenPosition(state, now);
  }

  if (isPastFlatTime(now)) {
    return { status: "skipped", summary: "past flat time, no position open" };
  }
  if (!isEntryWindow(now)) {
    return { status: "skipped", summary: "outside entry window" };
  }

  const todayEt = todayEtDateString(now);
  if (getTradesToday(todayEt) >= MAX_TRADES_PER_DAY) {
    return { status: "skipped", summary: `max ${MAX_TRADES_PER_DAY} trades/day reached` };
  }

  return handleEntrySearch(todayEt, now);
}

async function handleEntrySearch(todayEt: string, now: Date): Promise<ScanResult> {
  let bars;
  try {
    bars = await fetchAllTimeframes(now);
  } catch (err) {
    return { status: "failure", summary: `market data fetch failed: ${errorMessage(err)}` };
  }

  const signal = evaluateCallEntry(bars.bars1m, bars.bars5m, bars.bars15m, bars.bars30m);
  if (!signal) {
    return { status: "skipped", summary: "no setup" };
  }

  const check = await checkDailyLossLimit(callRobinhoodTool);
  if (!check.allowed) {
    await notifyOwner(`🚫 MTTP: a CALL setup fired but a new trade is blocked — ${check.reason}`);
    return { status: "skipped", summary: `signal found but blocked: ${check.reason}` };
  }

  try {
    await callRobinhoodTool("place_equity_order", {
      symbol: "SPY",
      side: "buy",
      type: "market",
      dollar_amount: POSITION_DOLLAR_AMOUNT,
      time_in_force: "gfd",
    });
  } catch (err) {
    await notifyOwner(`⚠️ MTTP: CALL setup fired but the buy order failed: ${errorMessage(err)}`);
    return { status: "failure", summary: `order placement failed: ${errorMessage(err)}` };
  }

  openPosition({
    side: "buy",
    entryPrice: signal.entryPrice,
    stopPrice: signal.stopPrice,
    targetPrice: signal.targetPrice,
    entryTime: now.toISOString(),
    quantity: POSITION_DOLLAR_AMOUNT,
  });
  incrementTradesToday(todayEt);

  await notifyOwner(
    `📈 MTTP CALL entry: bought ~$${POSITION_DOLLAR_AMOUNT} of SPY near $${signal.entryPrice.toFixed(2)}.\n` +
      `Stop: $${signal.stopPrice.toFixed(2)} | Target: $${signal.targetPrice.toFixed(2)}\n` +
      signal.reasons.map((r) => `• ${r}`).join("\n")
  );

  return { status: "success", summary: `entered CALL at ${signal.entryPrice}` };
}

async function handleOpenPosition(state: TradingStateRow, now: Date): Promise<ScanResult> {
  let bars5m;
  try {
    bars5m = await fetch5mBars(now);
  } catch (err) {
    return { status: "failure", summary: `market data fetch failed: ${errorMessage(err)}` };
  }

  const position = {
    entryPrice: state.position_entry_price!,
    stopPrice: state.position_stop_price!,
    targetPrice: state.position_target_price!,
    entryTime: state.position_entry_time!,
  };

  const exitReason: ExitReason | "flat_time" | null = isPastFlatTime(now) ? "flat_time" : evaluateExit(position, bars5m, now);
  if (!exitReason) {
    return { status: "skipped", summary: "position open, no exit condition yet" };
  }

  let sharesAvailable: string;
  try {
    sharesAvailable = await getSharesAvailableForSells();
  } catch (err) {
    await notifyOwner(
      `⚠️ MTTP: exit condition (${exitReason}) fired but couldn't determine the current SPY share count to sell — check your position manually. (${errorMessage(err)})`
    );
    return { status: "failure", summary: `could not resolve shares to sell: ${errorMessage(err)}` };
  }

  try {
    await callRobinhoodTool("place_equity_order", {
      symbol: "SPY",
      side: "sell",
      type: "market",
      quantity: sharesAvailable,
      time_in_force: "gfd",
    });
  } catch (err) {
    await notifyOwner(`⚠️ MTTP: exit condition (${exitReason}) fired but the sell order failed: ${errorMessage(err)} — check your position manually.`);
    return { status: "failure", summary: `exit order failed: ${errorMessage(err)}` };
  }

  closePosition();

  const latestClose = bars5m.at(-1)?.close;
  await notifyOwner(
    `📉 MTTP exit (${exitReason}): sold ${sharesAvailable} SPY shares${latestClose ? ` near $${latestClose.toFixed(2)}` : ""}.\n` +
      `Entry was $${position.entryPrice.toFixed(2)}, stop $${position.stopPrice.toFixed(2)}, target $${position.targetPrice.toFixed(2)}.`
  );

  return { status: "success", summary: `exited on ${exitReason}` };
}

async function getSharesAvailableForSells(): Promise<string> {
  const accountNumber = await resolveAgenticAccountNumber(callRobinhoodTool);
  const result = (await callRobinhoodTool("get_equity_positions", { account_number: accountNumber, nonzero: true })) as {
    data?: { results?: Array<{ symbol?: string; shares_available_for_sells?: string }> };
  };
  const spyPosition = result?.data?.results?.find((p) => p.symbol === "SPY");
  if (!spyPosition?.shares_available_for_sells) {
    throw new Error("no SPY position with shares_available_for_sells found");
  }
  return spyPosition.shares_available_for_sells;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
