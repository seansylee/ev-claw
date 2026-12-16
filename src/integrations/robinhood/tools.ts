import { hasRobinhoodSession, getValidAccessToken } from "./session.js";
import { config } from "../../config.js";
import { ROBINHOOD_MCP_URL } from "./mcpClient.js";

export { ROBINHOOD_MCP_URL };

/**
 * Explicit allowlist of read-only Robinhood MCP tool names ev-claw is
 * permitted to call. Populated by hand on 2026-12-15 after a real login,
 * by calling tools/list against the authenticated server directly (104
 * tools total) and classifying every single one — see PLAN.md Deviations
 * for the exact session. The rule applied was maximally conservative: only
 * `get_*`, `search`, `preview_*`, `review_*`, and `run_scan` (which runs an
 * existing saved scan against live data — no create/update involved) made
 * the cut. Every `place_*`, `cancel_*`, `create_*`, `update_*`, `delete_*`,
 * `add_*`, `remove_*`, `follow_*`/`unfollow_*`, `exercise_*`, `mark_*`, and
 * `decline_*` tool is excluded — including ones with zero financial risk
 * (e.g. renaming a watchlist, editing a chart drawing) — because the goal
 * right now is an unambiguous research-only boundary, not a case-by-case
 * risk judgment per tool. Revisit deliberately, not by loosening this list
 * casually, if non-trading mutations are ever wanted.
 *
 * As long as this stays non-empty, getRobinhoodMcpServerConfig() below will
 * connect the real server with exactly this allowlist passed to
 * `allowedTools` in brain.ts — never more. Clearing this list back to `[]`
 * fully disconnects Robinhood again (see the function below).
 */
export const ROBINHOOD_READONLY_TOOL_NAMES: string[] = [
  "mcp__robinhood__get_accounts",
  "mcp__robinhood__get_advanced_orders",
  "mcp__robinhood__get_alert_log",
  "mcp__robinhood__get_alerts",
  "mcp__robinhood__get_bank_accounts",
  "mcp__robinhood__get_banking_transactions",
  "mcp__robinhood__get_credit_card_account",
  "mcp__robinhood__get_credit_transactions",
  "mcp__robinhood__get_crypto_account_onboarding_info",
  "mcp__robinhood__get_crypto_orders",
  "mcp__robinhood__get_crypto_positions",
  "mcp__robinhood__get_crypto_quotes",
  "mcp__robinhood__get_currency_pairs",
  "mcp__robinhood__get_earnings_calendar",
  "mcp__robinhood__get_earnings_results",
  "mcp__robinhood__get_equity_analyst_ratings",
  "mcp__robinhood__get_equity_fundamentals",
  "mcp__robinhood__get_equity_historicals",
  "mcp__robinhood__get_equity_orders",
  "mcp__robinhood__get_equity_positions",
  "mcp__robinhood__get_equity_price_book",
  "mcp__robinhood__get_equity_quotes",
  "mcp__robinhood__get_equity_tax_lots",
  "mcp__robinhood__get_equity_technical_indicators",
  "mcp__robinhood__get_equity_tradability",
  "mcp__robinhood__get_financials",
  "mcp__robinhood__get_index_historicals",
  "mcp__robinhood__get_index_quotes",
  "mcp__robinhood__get_indexes",
  "mcp__robinhood__get_legend_chart_values",
  "mcp__robinhood__get_legend_charts",
  "mcp__robinhood__get_legend_custom_indicators",
  "mcp__robinhood__get_legend_drawings",
  "mcp__robinhood__get_legend_indicator_catalog",
  "mcp__robinhood__get_legend_indicators",
  "mcp__robinhood__get_legend_layouts",
  "mcp__robinhood__get_legend_script_reference",
  "mcp__robinhood__get_limited_margin_upgrade_info",
  "mcp__robinhood__get_option_chains",
  "mcp__robinhood__get_option_historicals",
  "mcp__robinhood__get_option_instruments",
  "mcp__robinhood__get_option_level_upgrade_info",
  "mcp__robinhood__get_option_orders",
  "mcp__robinhood__get_option_positions",
  "mcp__robinhood__get_option_quotes",
  "mcp__robinhood__get_option_watchlist",
  "mcp__robinhood__get_pnl_trade_history",
  "mcp__robinhood__get_politician_trades",
  "mcp__robinhood__get_popular_watchlists",
  "mcp__robinhood__get_portfolio",
  "mcp__robinhood__get_realized_pnl",
  "mcp__robinhood__get_scanner_datapoints",
  "mcp__robinhood__get_scanner_filter_specs",
  "mcp__robinhood__get_scans",
  "mcp__robinhood__get_sec_filing",
  "mcp__robinhood__get_sec_filing_facts",
  "mcp__robinhood__get_sec_filing_facts_catalog",
  "mcp__robinhood__get_sec_filing_index",
  "mcp__robinhood__get_trade_approval_setting",
  "mcp__robinhood__get_trade_approvals",
  "mcp__robinhood__get_watchlist_items",
  "mcp__robinhood__get_watchlists",
  "mcp__robinhood__preview_crypto_order",
  "mcp__robinhood__preview_scan",
  "mcp__robinhood__review_advanced_order",
  "mcp__robinhood__review_equity_order",
  "mcp__robinhood__review_option_order",
  "mcp__robinhood__run_scan",
  "mcp__robinhood__search",
];

/**
 * Order-management tools reachable only when config.autoTradingEnabled is
 * true (EV_CLAW_AUTO_TRADING_ENABLED, default false). Deliberately does
 * NOT include place_equity_order — that tool is never exposed to the model
 * directly, anywhere, by anything, full stop. Placing a real order only
 * ever happens through agent/tools/robinhoodTradingTools.ts's
 * place_guarded_equity_order (a local ev-claw tool, not this remote one),
 * which runs the -$300 daily-loss check (integrations/robinhood/
 * tradingGuard.ts) in plain code before calling Robinhood's real
 * place_equity_order itself. cancel_equity_order stays ungated by that
 * check on purpose: cancelling is how you stop/reduce risk, not how you
 * take more of it, so it shouldn't be blocked by a loss limit that exists
 * specifically to stop new risk-taking.
 *
 * There is still no canUseTool/Discord-approval gate in ev-claw for any of
 * this — once config.autoTradingEnabled is true, place_guarded_equity_order
 * executes immediately once its one check passes, with no human
 * confirmation, by Sean's explicit, repeated, informed choice (see PLAN.md
 * Deviations) — not an oversight.
 */
export const ROBINHOOD_TRADING_TOOL_NAMES: string[] = ["mcp__robinhood__cancel_equity_order"];

/**
 * The full Robinhood allowedTools list for the current config: always the
 * read-only tools (once non-empty — see above), plus the trading tools only
 * when the master switch is on. This is the one place that decision is
 * made — brain.ts should always go through this function, never reference
 * ROBINHOOD_TRADING_TOOL_NAMES directly.
 */
export function getRobinhoodAllowedToolNames(): string[] {
  if (!config.autoTradingEnabled) return ROBINHOOD_READONLY_TOOL_NAMES;
  return [...ROBINHOOD_READONLY_TOOL_NAMES, ...ROBINHOOD_TRADING_TOOL_NAMES];
}

export interface McpHttpServerConfig {
  type: "http";
  url: string;
  headers: Record<string, string>;
}

/**
 * Returns the remote MCP server config to pass as `options.mcpServers.robinhood`,
 * or undefined if Robinhood shouldn't be connected at all this turn (no
 * session yet, or the read-only allowlist is still empty — see above).
 */
export async function getRobinhoodMcpServerConfig(): Promise<McpHttpServerConfig | undefined> {
  if (ROBINHOOD_READONLY_TOOL_NAMES.length === 0) return undefined;
  if (!hasRobinhoodSession()) return undefined;

  const accessToken = await getValidAccessToken();
  return {
    type: "http",
    url: ROBINHOOD_MCP_URL,
    headers: { Authorization: `Bearer ${accessToken}` },
  };
}
