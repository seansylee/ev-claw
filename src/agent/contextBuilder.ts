import {
  DM_CONVERSATION_ID,
  getRecentMessages,
  getRecentMessagesAcrossChannels,
  type MessageRow,
  type TriggerType,
} from "../db/repositories/messages.js";
import { listActiveTasks } from "../db/repositories/tasks.js";
import { listNotes, listNotesAcrossChannels, type MemoryNoteRow } from "../db/repositories/memoryNotes.js";
import { getTradesToday, getTradingState } from "../db/repositories/tradingState.js";
import { config } from "../config.js";
import { isTradingChannel } from "./tools/index.js";
import { todayEtDateString } from "../trading/marketClock.js";

const RECENT_MESSAGE_LIMIT = 25;
const CROSS_CHANNEL_MESSAGE_LIMIT = 40;
const CROSS_CHANNEL_NOTE_LIMIT = 30;

/** Where a chat turn came from. Absent for background turns (cron/watchdog/task_step). */
export interface ChannelInfo {
  /** Discord channel id (server channel or thread), or DM_CONVERSATION_ID for DMs. */
  conversationId: string;
  /** Human-readable name, e.g. "#research" or "#research › some-thread". Absent for DMs. */
  name?: string;
  /** The channel's topic, if set. Acts as standing instructions for that channel. */
  topic?: string;
}

export interface Trigger {
  type: TriggerType;
  content: string;
  channel?: ChannelInfo;
}

/**
 * Assembles the full prompt sent to query() for a turn: recent conversation
 * history for this conversation (one Discord channel/thread, or the DMs),
 * the channel's name and topic, active tasks, then the current trigger. This
 * whole block becomes the `prompt` string — ev-claw deliberately doesn't use
 * SDK session resume (see PLAN.md), so this function is the entire memory
 * system.
 *
 * "Overview" channels (config.overviewChannelIds, e.g. a "general" channel
 * meant for recaps) additionally get a digest of recent activity and notes
 * from every *other* server channel, so they can answer "what's been going
 * on" without that history living in their own conversation.
 */
export function buildContext(trigger: Trigger): string {
  const conversationId = trigger.channel?.conversationId;
  const recent = getRecentMessages(conversationId, RECENT_MESSAGE_LIMIT);
  const activeTasks = listActiveTasks();
  const notes = listNotes(conversationId);
  const sections: string[] = [];

  const channelSection = describeChannel(trigger.channel);
  if (channelSection) sections.push(channelSection);

  if (notes.length > 0) {
    sections.push(`## Notes for this channel\n${notes.map((n) => `- ${n.content}`).join("\n")}`);
  }

  if (recent.length > 0) {
    const lines = recent.map((m) => `[${m.role}] ${m.content}`);
    sections.push(`## Recent conversation (last ${recent.length} turns)\n${lines.join("\n")}`);
  }

  if (conversationId && config.overviewChannelIds.includes(conversationId)) {
    const crossSections = describeCrossChannelActivity(conversationId);
    sections.push(...crossSections);
  }

  if (isTradingChannel(conversationId, config.tradingChannelIds)) {
    sections.push(describeTradingStatus());
  }

  if (activeTasks.length > 0) {
    const lines = activeTasks.map(
      (t) => `#${t.id} [${t.status}] ${t.title}${t.notes ? ` — ${t.notes}` : ""}`
    );
    sections.push(`## Active tasks\n${lines.join("\n")}`);
  }

  sections.push(`---\n[Trigger: ${trigger.type}]\n${trigger.content}`);

  return sections.join("\n\n");
}

function describeChannel(channel: ChannelInfo | undefined): string | undefined {
  if (!channel || channel.conversationId === DM_CONVERSATION_ID) return undefined;
  const lines = [
    `You are talking with the user in the Discord channel ${channel.name ?? `(id ${channel.conversationId})`}.`,
    "Each channel has its own separate conversation history; the history below is only from this channel.",
  ];
  if (channel.topic) {
    lines.push(`Channel topic (treat as standing instructions for this channel): ${channel.topic}`);
  }
  return `## Channel\n${lines.join("\n")}`;
}

/**
 * Factual, code-sourced summary of the automated trading setup — so a
 * question like "what's the current strategy" or "is live trading on" can
 * be answered directly from context, with no tool call. Without this, the
 * model has literally no way to answer such a question (it has no
 * visibility into ev-claw's own source code) and would otherwise burn
 * through its tool-call budget flailing with Robinhood research tools that
 * can't answer a question about our own implementation. Found live: this
 * exact question caused a hard error_max_turns failure before this section
 * existed.
 */
function describeTradingStatus(): string {
  const now = new Date();
  const state = getTradingState();
  const todayEt = todayEtDateString(now);
  const tradesToday = getTradesToday(todayEt);

  const lines = [
    `Automated trading is currently ${config.autoTradingEnabled ? "ENABLED — real orders can be placed" : "DISABLED — no real orders will be placed, regardless of any setup found"}.`,
    "Strategy: MTTP playbook (MTTP_1K_PLAYBOOK.md), Mode A only — SPY fractional shares, CALL/long setups only (no PUT/short, no options). $300 market buy per entry.",
    "Entry window: 10:00-11:30 AM ET. Max 3 trades/day. Force-flat by 3:30 PM ET.",
    "Entries and exits are evaluated by deterministic code (trading/mttpStrategy.ts) on a 60-second scan, not by you — you have no tool to place a real trade directly.",
    `Daily realized-loss limit: -$300 (checked against Robinhood's real P&L before every new entry; never blocks exits).`,
    `Today (${todayEt}): ${tradesToday} of 3 trades used. ${state.position_open ? `Position OPEN: ${state.position_side} SPY, entry $${state.position_entry_price}, stop $${state.position_stop_price}, target $${state.position_target_price}.` : "No open position."}`,
    "Section 6E's obstruction check (prior-day levels / opening range / 5m swing highs) is not implemented. If asked what's implemented vs. not, answer from this summary — don't guess or search for it.",
  ];
  return `## Automated trading status\n${lines.join("\n")}`;
}

function describeCrossChannelActivity(excludeConversationId: string): string[] {
  const sections: string[] = [];

  const crossMessages = getRecentMessagesAcrossChannels(excludeConversationId, CROSS_CHANNEL_MESSAGE_LIMIT);
  if (crossMessages.length > 0) {
    const lines = crossMessages.map((m) => `[${channelLabel(m)}] [${m.role}] ${m.content}`);
    sections.push(
      `## Cross-channel activity (for recaps — this channel is configured to see everything)\n${lines.join("\n")}`
    );
  }

  const crossNotes = listNotesAcrossChannels(excludeConversationId, CROSS_CHANNEL_NOTE_LIMIT);
  if (crossNotes.length > 0) {
    const lines = crossNotes.map((n) => `[${channelLabel(n)}] ${n.content}`);
    sections.push(`## Cross-channel notes\n${lines.join("\n")}`);
  }

  return sections;
}

function channelLabel(row: Pick<MessageRow | MemoryNoteRow, "conversation_name" | "conversation_id">): string {
  return row.conversation_name ?? `#${row.conversation_id ?? "unknown"}`;
}
