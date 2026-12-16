/**
 * Low-level direct calls to the Robinhood Trading MCP's `tools/call` method,
 * bypassing the Claude Agent SDK entirely — used by tradingGuard.ts to check
 * today's realized P&L from plain server-side code, with no model involved
 * and nothing for a model to skip or misjudge. The server replies as
 * text/event-stream even for a single-shot POST (confirmed live); each
 * event is a `data: <json>` line.
 */
import { getValidAccessToken } from "./session.js";

export const ROBINHOOD_MCP_URL = "https://agent.robinhood.com/mcp/trading";

export class RobinhoodToolCallError extends Error {}

let nextId = 1;

export async function callRobinhoodTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const token = await getValidAccessToken();
  const res = await fetch(ROBINHOOD_MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });

  const raw = await res.text();
  if (!res.ok) {
    throw new RobinhoodToolCallError(`${name} failed with HTTP ${res.status}: ${raw.slice(0, 500)}`);
  }

  const json = parseJsonRpcResponse(raw);
  if (json.error) {
    throw new RobinhoodToolCallError(`${name} returned an error: ${JSON.stringify(json.error)}`);
  }

  const content = (json.result as { content?: Array<{ type: string; text?: string }> } | undefined)?.content;
  const textBlock = content?.find((c) => c.type === "text")?.text;
  if (textBlock === undefined) {
    throw new RobinhoodToolCallError(`${name} result had no text content: ${JSON.stringify(json.result)}`);
  }

  try {
    return JSON.parse(textBlock);
  } catch {
    // Some tools may return plain text rather than JSON; hand it back as-is.
    return textBlock;
  }
}

function parseJsonRpcResponse(raw: string): { result?: unknown; error?: unknown } {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed);
  }
  const dataLine = trimmed
    .split("\n")
    .find((line) => line.startsWith("data: "));
  if (!dataLine) {
    throw new RobinhoodToolCallError(`Unrecognized response format: ${raw.slice(0, 300)}`);
  }
  return JSON.parse(dataLine.slice("data: ".length));
}
