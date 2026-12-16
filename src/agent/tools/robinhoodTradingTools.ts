import { z } from "zod";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { callRobinhoodTool } from "../../integrations/robinhood/mcpClient.js";
import { checkDailyLossLimit, DAILY_LOSS_LIMIT_USD } from "../../integrations/robinhood/tradingGuard.js";

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

/**
 * The ONLY way a model turn can place a real Robinhood order. Robinhood's
 * own place_equity_order tool is never included in any allowedTools list
 * anywhere in this codebase (see integrations/robinhood/tools.ts) — this
 * wrapper calls it directly via mcpClient.ts, server-side, only after
 * checkDailyLossLimit() passes. There is no path from the model to a real
 * order that skips this check.
 *
 * Still gated the same way everything trading-related is: only registered
 * in agent/tools/index.ts when config.autoTradingEnabled is true AND the
 * turn is in an allowlisted trading channel (see brain.ts).
 */
export const placeGuardedEquityOrderTool = tool(
  "place_guarded_equity_order",
  `Place a REAL equity order on the user's Robinhood account, after checking today's realized P&L against a -$${DAILY_LOSS_LIMIT_USD} daily loss limit. If that limit has been reached, this refuses and places nothing — there is no other tool that places real orders. Account is resolved automatically (the one Robinhood account with agentic trading enabled); do not ask the user for an account number.`,
  {
    symbol: z.string().describe("Stock ticker symbol, e.g. SPY"),
    side: z.enum(["buy", "sell"]),
    type: z.enum(["market", "limit", "stop_market", "stop_limit"]),
    quantity: z.string().optional().describe("Number of shares (decimals allowed only for market+gfd+regular_hours)"),
    dollar_amount: z.string().optional().describe("USD notional, e.g. '100.00' — market+gfd only"),
    limit_price: z.string().optional().describe("Required for limit/stop_limit"),
    stop_price: z.string().optional().describe("Required for stop_market/stop_limit"),
    time_in_force: z.enum(["gfd", "gtc"]).optional(),
    market_hours: z.enum(["regular_hours", "extended_hours", "all_day_hours"]).optional(),
  },
  async (args) => {
    const check = await checkDailyLossLimit(callRobinhoodTool);
    if (!check.allowed) {
      return text(`TRADE BLOCKED — ${check.reason}`);
    }

    const result = await callRobinhoodTool("place_equity_order", args);
    return text(JSON.stringify(result));
  }
);
