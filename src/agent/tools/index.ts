import { createSdkMcpServer, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { createTaskTool, getTaskTool, listTasksTool, updateTaskStatusTool } from "./taskTools.js";
import { createMemoryTools } from "./memoryTools.js";
import { placeGuardedEquityOrderTool } from "./robinhoodTradingTools.js";

/**
 * Whether conversationId should attempt connecting the Robinhood MCP server,
 * given the explicit allowlist in config.tradingChannelIds. A plain function
 * (not inlined) because this is the one gating decision worth testing
 * directly — it's the only thing standing between real financial account
 * data/capability and every other channel. See
 * integrations/robinhood/tools.ts for the second gate (the read-only tool
 * allowlist) applied on top of this one in brain.ts.
 */
export function isTradingChannel(conversationId: string | undefined, allowlist: string[]): boolean {
  return conversationId !== undefined && allowlist.includes(conversationId);
}

/**
 * One in-process MCP server per turn, built fresh so the memory tools can be
 * scoped (via closure) to the conversation the turn is happening in — see
 * memoryTools.ts. Task tools stay global across channels (see PLAN.md
 * Deviations), so they're created once and reused. All low-risk (local
 * SQLite mutations, no external side effects), hence auto-allowed.
 *
 * Robinhood's research tools are NOT here — they're a real remote MCP
 * server (agent.robinhood.com), wired in separately by brain.ts via
 * integrations/robinhood/tools.ts. place_guarded_equity_order IS a local
 * tool (only included when includeGuardedTrading is true) specifically so
 * the -$300 daily-loss check in robinhoodTradingTools.ts can run in plain
 * server-side code before a real order is ever placed — Robinhood's raw
 * place_equity_order is never exposed to the model at all, anywhere.
 */
export function createEvClawTools(
  conversationId: string | undefined,
  conversationName: string | undefined,
  opts: { includeGuardedTrading: boolean } = { includeGuardedTrading: false }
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
  if (opts.includeGuardedTrading) {
    tools.push(placeGuardedEquityOrderTool);
  }
  return createSdkMcpServer({ name: "ev-claw", version: "0.1.0", tools });
}

/** Tool names always available, regardless of channel. */
export const EV_CLAW_TOOL_NAMES = [
  "mcp__ev-claw__create_task",
  "mcp__ev-claw__list_tasks",
  "mcp__ev-claw__get_task",
  "mcp__ev-claw__update_task_status",
  "mcp__ev-claw__save_note",
  "mcp__ev-claw__list_notes",
];

/** Only ever passed into allowedTools when includeGuardedTrading was true for createEvClawTools() this turn. */
export const EV_CLAW_GUARDED_TRADING_TOOL_NAMES = ["mcp__ev-claw__place_guarded_equity_order"];
