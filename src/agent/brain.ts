import { query } from "@anthropic-ai/claude-agent-sdk";
import { config } from "../config.js";
import { buildContext, type Trigger } from "./contextBuilder.js";
import { insertMessage } from "../db/repositories/messages.js";
import { createEvClawTools, EV_CLAW_GUARDED_TRADING_TOOL_NAMES, EV_CLAW_TOOL_NAMES, isTradingChannel } from "./tools/index.js";
import { getRobinhoodMcpServerConfig, getRobinhoodAllowedToolNames } from "../integrations/robinhood/tools.js";

const QUERY_TIMEOUT_MS = 60_000;

/**
 * Runs one full turn: persist the incoming trigger, build the context prompt
 * from recent conversation history (see contextBuilder.ts), call the SDK,
 * persist the reply, and return it.
 *
 * Each call is an independent, fresh query() — no SDK session resume (see
 * PLAN.md "Verified SDK facts" for why). Custom task tools are enabled and
 * auto-allowed (all low-risk, local DB mutations); built-in tools (Bash,
 * Write, etc.) stay disabled until M5 adds the canUseTool confirmation gate.
 *
 * Every call is bounded by QUERY_TIMEOUT_MS via abortController. Without
 * this, a single hung query() (network stall, SDK-internal issue, etc.)
 * wedges the interactive/background lane forever — everything queued behind
 * it in that lane silently never runs. Found live: a chat message hung with
 * no error and no reply, blocking a later test message queued right behind
 * it in the same lane. Always persists *some* assistant reply so the lane
 * can move on and the conversation history stays consistent.
 */
export async function runTurn(trigger: Trigger, opts: { discordMessageId?: string } = {}): Promise<string> {
  insertMessage({
    role: "user",
    content: trigger.content,
    triggerType: trigger.type,
    discordMessageId: opts.discordMessageId,
    conversationId: trigger.channel?.conversationId,
    conversationName: trigger.channel?.name,
  });

  const prompt = buildContext(trigger);
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), QUERY_TIMEOUT_MS);

  // Robinhood's official Trading MCP (agent.robinhood.com) is only ever
  // *attempted* in explicitly allowlisted channels (config.tradingChannelIds).
  // getRobinhoodAllowedToolNames() decides, separately, whether that also
  // includes real order-placement tools (config.autoTradingEnabled, off by
  // default) — see integrations/robinhood/tools.ts and PLAN.md.
  const isTrading = isTradingChannel(trigger.channel?.conversationId, config.tradingChannelIds);
  const includeGuardedTrading = isTrading && config.autoTradingEnabled;
  let robinhoodMcp;
  if (isTrading) {
    try {
      robinhoodMcp = await getRobinhoodMcpServerConfig();
    } catch (err) {
      console.error("[brain] Robinhood MCP connection failed for this turn:", err);
    }
  }

  let finalText = "";
  try {
    for await (const message of query({
      prompt,
      options: {
        // Trading-channel turns can use a stronger model (EV_CLAW_TRADING_MODEL)
        // without raising the cost of every background tick elsewhere.
        model: (isTrading && config.tradingModel) || config.model,
        tools: [], // no built-in tools yet — see M1/M5 in PLAN.md
        // Built fresh per turn so save_note/list_notes are scoped to this
        // conversation (channel or DM) via closure — see tools/memoryTools.ts.
        mcpServers: {
          "ev-claw": createEvClawTools(trigger.channel?.conversationId, trigger.channel?.name, {
            includeGuardedTrading,
          }),
          ...(robinhoodMcp ? { robinhood: robinhoodMcp } : {}),
        },
        allowedTools: [
          ...EV_CLAW_TOOL_NAMES,
          ...(includeGuardedTrading ? EV_CLAW_GUARDED_TRADING_TOOL_NAMES : []),
          ...(robinhoodMcp ? getRobinhoodAllowedToolNames() : []),
        ],
        maxTurns: 8, // allow a few tool-call round trips per user prompt
        abortController,
      },
    })) {
      if (message.type === "result") {
        finalText =
          message.subtype === "success"
            ? message.result
            : `(agent error: ${message.subtype} — ${message.errors.join("; ")})`;
      }
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      console.error(`[brain] query() timed out after ${QUERY_TIMEOUT_MS}ms and was aborted`);
      finalText = `(that took longer than ${QUERY_TIMEOUT_MS / 1000}s and was cancelled — please try again)`;
    } else {
      throw err;
    }
  } finally {
    clearTimeout(timer);
  }

  const reply = finalText || "(no response)";

  insertMessage({
    role: "assistant",
    content: reply,
    triggerType: trigger.type,
    conversationId: trigger.channel?.conversationId,
    conversationName: trigger.channel?.name,
  });

  return reply;
}
