import { z } from "zod";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { getPortfolio, getPositions, getQuote, getWatchlistSymbols } from "../../integrations/robinhood/client.js";

function text(value: string) {
  return { content: [{ type: "text" as const, text: value }] };
}

function errorText(err: unknown): ReturnType<typeof text> {
  const message = err instanceof Error ? err.message : String(err);
  return text(`Robinhood request failed: ${message}`);
}

/**
 * Read-only Robinhood tools, scoped to whichever channel(s) config.tradingChannelIds
 * allows (see tools/index.ts) — never available anywhere else, since this
 * surfaces real financial account data. No order-placement tool exists;
 * that's a deliberate scope limit until a confirmation gate exists (see
 * PLAN.md).
 */
export const getPortfolioTool = tool(
  "get_portfolio",
  "Get the user's Robinhood account summary: total equity, buying power, and cash.",
  {},
  async () => {
    try {
      const p = await getPortfolio();
      return text(`Equity: $${p.equity}\nBuying power: $${p.buyingPower}\nCash: $${p.cash}`);
    } catch (err) {
      return errorText(err);
    }
  }
);

export const getPositionsTool = tool(
  "get_positions",
  "List the user's current Robinhood stock positions (symbol, quantity, average buy price).",
  {},
  async () => {
    try {
      const positions = await getPositions();
      if (positions.length === 0) return text("No open positions.");
      return text(positions.map((p) => `${p.symbol}: ${p.quantity} shares @ avg $${p.averageBuyPrice}`).join("\n"));
    } catch (err) {
      return errorText(err);
    }
  }
);

export const getWatchlistTool = tool(
  "get_watchlist",
  "List the symbols on the user's default Robinhood watchlist.",
  {},
  async () => {
    try {
      const symbols = await getWatchlistSymbols();
      if (symbols.length === 0) return text("Watchlist is empty.");
      return text(symbols.join(", "));
    } catch (err) {
      return errorText(err);
    }
  }
);

export const getQuoteTool = tool(
  "get_quote",
  "Get the latest quote for a stock symbol (last trade price, previous close).",
  { symbol: z.string().describe("Stock ticker symbol, e.g. AAPL") },
  async (args) => {
    try {
      const q = await getQuote(args.symbol);
      return text(`${q.symbol}: $${q.lastPrice} (previous close $${q.previousClose})`);
    } catch (err) {
      return errorText(err);
    }
  }
);
