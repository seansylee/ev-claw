import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { createTaskTool, getTaskTool, listTasksTool, updateTaskStatusTool } from "./taskTools.js";
import { createMemoryTools } from "./memoryTools.js";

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
 * Robinhood is NOT one of these tools — it's a real remote MCP server
 * (agent.robinhood.com), wired in separately by brain.ts via
 * integrations/robinhood/tools.ts, not a local SDK tool definition.
 */
export function createEvClawTools(conversationId: string | undefined, conversationName: string | undefined) {
  const { saveNoteTool, listNotesTool } = createMemoryTools(conversationId, conversationName);
  return createSdkMcpServer({
    name: "ev-claw",
    version: "0.1.0",
    tools: [createTaskTool, listTasksTool, getTaskTool, updateTaskStatusTool, saveNoteTool, listNotesTool],
  });
}

/** Full tool names as the model sees them: `mcp__ev-claw__<tool>`. */
export const EV_CLAW_TOOL_NAMES = [
  "mcp__ev-claw__create_task",
  "mcp__ev-claw__list_tasks",
  "mcp__ev-claw__get_task",
  "mcp__ev-claw__update_task_status",
  "mcp__ev-claw__save_note",
  "mcp__ev-claw__list_notes",
];
