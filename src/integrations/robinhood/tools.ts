import { hasRobinhoodSession, getValidAccessToken } from "./session.js";

export const ROBINHOOD_MCP_URL = "https://agent.robinhood.com/mcp/trading";

/**
 * Explicit allowlist of read-only Robinhood MCP tool names ev-claw is
 * permitted to call. DELIBERATELY EMPTY until a real login has happened and
 * someone has inspected the server's actual tool list (it exposes far more
 * than research — reportedly ~90 tools spanning watchlists, equities/options
 * trading, and crypto) and picked the read-only subset on purpose. Until
 * this is populated, getRobinhoodMcpServerConfig() below never connects the
 * server at all — not "connects but blocks everything", actually never
 * adds it to mcpServers — so there is zero chance of an unreviewed tool
 * (e.g. a trade-placement one) being reachable by accident.
 *
 * Names will look like `mcp__robinhood__<tool>` once confirmed; fill them
 * in here after running scripts/robinhood-oauth-login.ts and introspecting
 * the connected server's tools (e.g. via query()'s mcpServerStatus()/tool
 * listing, or Claude Code's /mcp command against the same server).
 */
export const ROBINHOOD_READONLY_TOOL_NAMES: string[] = [];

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
