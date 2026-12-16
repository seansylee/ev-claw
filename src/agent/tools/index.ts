import { createSdkMcpServer, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { createTaskTool, getTaskTool, listTasksTool, updateTaskStatusTool } from "./taskTools.js";
import { createMemoryTools } from "./memoryTools.js";
import { getPortfolioTool, getPositionsTool, getQuoteTool, getWatchlistTool } from "./robinhoodTools.js";

/**
 * Whether conversationId should get the Robinhood tools, given the explicit
 * allowlist in config.tradingChannelIds. A plain function (not inlined)
 * because this is the one gating decision in the whole tool set worth
 * testing directly — it's the only thing standing between "trading"-only
 * data and every other channel.
 */
export function isTradingChannel(conversationId: string | undefined, allowlist: string[]): boolean {
  return conversationId !== undefined && allowlist.includes(conversationId);
}

/**
 * One in-process MCP server per turn, built fresh so the memory tools can be
 * scoped (via closure) to the conversation the turn is happening in — see
 * memoryTools.ts. Task tools stay global across channels (see PLAN.md
 * Deviations), so they're created once and reused.
 *
 * Task/memory tools are low-risk (local SQLite mutations, no external side
 * effects) and auto-allowed. Robinhood's tools are read-only (no order
 * placement — see robinhoodTools.ts) but surface real financial data, so
 * they're only included at all when `includeRobinhood` is true — the caller
 * (brain.ts) decides that from isTradingChannel() above.
 */
export function createEvClawTools(
  conversationId: string | undefined,
  conversationName: string | undefined,
  opts: { includeRobinhood: boolean }
) {
  const { saveNoteTool, listNotesTool } = createMemoryTools(conversationId, conversationName);
  const tools: SdkMcpToolDefinition<any>[] = [
    createTaskTool,
    listTasksTool,
    getTaskTool,
    updateTaskStatusTool,
    saveNoteTool,
    listNotesTool,
  ];
  if (opts.includeRobinhood) {
    tools.push(getPortfolioTool, getPositionsTool, getWatchlistTool, getQuoteTool);
  }
  return createSdkMcpServer({ name: "ev-claw", version: "0.1.0", tools });
}

const BASE_TOOL_NAMES = [
  "mcp__ev-claw__create_task",
  "mcp__ev-claw__list_tasks",
  "mcp__ev-claw__get_task",
  "mcp__ev-claw__update_task_status",
  "mcp__ev-claw__save_note",
  "mcp__ev-claw__list_notes",
];

const ROBINHOOD_TOOL_NAMES = [
  "mcp__ev-claw__get_portfolio",
  "mcp__ev-claw__get_positions",
  "mcp__ev-claw__get_watchlist",
  "mcp__ev-claw__get_quote",
];

/** Tool names to pass as `allowedTools`, matching exactly what createEvClawTools registered. */
export function evClawToolNames(opts: { includeRobinhood: boolean }): string[] {
  return opts.includeRobinhood ? [...BASE_TOOL_NAMES, ...ROBINHOOD_TOOL_NAMES] : BASE_TOOL_NAMES;
}
