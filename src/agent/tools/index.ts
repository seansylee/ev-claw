import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { createTaskTool, getTaskTool, listTasksTool, updateTaskStatusTool } from "./taskTools.js";
import { createMemoryTools } from "./memoryTools.js";

/**
 * One in-process MCP server per turn, built fresh so the memory tools can be
 * scoped (via closure) to the conversation the turn is happening in — see
 * memoryTools.ts. Task tools stay global across channels (see PLAN.md
 * Deviations), so they're created once and reused.
 *
 * Every tool here is low-risk (local SQLite mutations, no external side
 * effects), so they're all auto-allowed in brain.ts's `allowedTools` rather
 * than gated behind a confirmation flow — that machinery (canUseTool,
 * Discord approve/deny) is reserved for genuinely risky built-in tools
 * (Bash, Write, Edit) added in M5.
 */
export function createEvClawTools(conversationId: string | undefined) {
  const { saveNoteTool, listNotesTool } = createMemoryTools(conversationId);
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
