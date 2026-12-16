/**
 * The -$300 daily realized-loss check Sean asked for. This is called from
 * inside place_guarded_equity_order's own handler (agent/tools/robinhoodTradingTools.ts)
 * — the model never has a path to Robinhood's raw place_equity_order tool at
 * all (see robinhood/tools.ts), so there is no way to place a real order
 * that skips this check, by construction.
 *
 * FAIL-SAFE BY DESIGN: any error, unexpected response shape, or inability
 * to resolve the agentic account blocks trading rather than allowing it.
 * A real stop-loss that fails open on error is not a real stop-loss.
 */
export const DAILY_LOSS_LIMIT_USD = 300;

type ToolCaller = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export interface DailyLossCheck {
  allowed: boolean;
  realizedPnlToday?: number;
  reason: string;
}

export async function checkDailyLossLimit(callTool: ToolCaller): Promise<DailyLossCheck> {
  let accountNumber: string;
  try {
    accountNumber = await resolveAgenticAccountNumber(callTool);
  } catch (err) {
    return {
      allowed: false,
      reason: `Could not resolve the agentic Robinhood account (${errorMessage(err)}) — failing safe, blocking the trade.`,
    };
  }

  let totalReturns: number;
  try {
    const pnl = (await callTool("get_realized_pnl", { account_number: accountNumber, span: "day" })) as {
      data?: { total_returns?: string };
    };
    const raw = pnl?.data?.total_returns;
    // Number(null) is 0, not NaN — a missing field must not silently read as "$0 P&L".
    totalReturns = raw === null || raw === undefined ? NaN : Number(raw);
  } catch (err) {
    return {
      allowed: false,
      reason: `Could not read today's realized P&L from Robinhood (${errorMessage(err)}) — failing safe, blocking the trade.`,
    };
  }

  if (!Number.isFinite(totalReturns)) {
    return {
      allowed: false,
      reason: "Robinhood's realized-P&L response didn't contain a usable number — failing safe, blocking the trade.",
    };
  }

  if (totalReturns <= -DAILY_LOSS_LIMIT_USD) {
    return {
      allowed: false,
      realizedPnlToday: totalReturns,
      reason: `Daily loss limit reached: today's realized P&L is $${totalReturns.toFixed(2)}, at or past the -$${DAILY_LOSS_LIMIT_USD} limit. No more trades today.`,
    };
  }

  return { allowed: true, realizedPnlToday: totalReturns, reason: "Within the daily loss limit." };
}

/** Exported for reuse by tradingScanJob.ts (get_equity_positions also needs account_number). */
export async function resolveAgenticAccountNumber(callTool: ToolCaller): Promise<string> {
  const result = (await callTool("get_accounts", {})) as {
    data?: { accounts?: Array<{ account_number?: string; agentic_allowed?: boolean }> };
  };
  const accounts = result?.data?.accounts ?? [];
  const agentic = accounts.find((a) => a.agentic_allowed === true);
  if (!agentic?.account_number) {
    throw new Error("no agentic_allowed=true account found");
  }
  return agentic.account_number;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
