import { hasRobinhoodSession, getValidAccessToken } from "./session.js";

export const ROBINHOOD_MCP_URL = "https://agent.robinhood.com/mcp/trading";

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
