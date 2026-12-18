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
import { listSetupsForSession } from "../db/repositories/mttpSetups.js";
import { getLedger } from "../db/repositories/mttpRiskLedger.js";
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
    sections.push(describeMttpV4Status());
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

/**
 * MTTP v4.0 (src/trading/mttp/) is a SEPARATE, additive engine from the
 * v3.1/Mode-A one described above — bidirectional (calls+puts), SPY+QQQ,
 * options-based. Grounded the same way: factual summary from code, so a
 * question about it doesn't burn tool-call budget flailing with Robinhood
 * research tools that can't answer questions about ev-claw's own code.
 */
function describeMttpV4Status(): string {
  const now = new Date();
  const todayEt = todayEtDateString(now);
  const setups = listSetupsForSession(todayEt);
  const ledger = getLedger(todayEt);
  const openPositions = setups.filter((s) => s.state === "POSITION_OPEN" || s.state === "EXIT_PENDING" || s.state === "ENTRY_PENDING");

  const lines = [
    `Separate from the Mode-A strategy above. ${config.mttpV4Enabled ? "ENABLED — polling real market/account data every 5s during market hours" : "DISABLED (EV_CLAW_MTTP_V4_ENABLED unset) — not running at all right now"}.`,
    `Mode: ${config.mttpV4SizingEnabled ? "SIZING ENABLED — will size positions and simulate paper fills" : "SIGNAL-ONLY — evaluates every gate and journals every candidate, but never opens a position (EV_CLAW_MTTP_V4_SIZING_ENABLED unset)"}.`,
    "Strategy: MTTP v4.0 spec, T1_COMBINED trigger only (the 4 research-only triggers under entryTriggers/research/ are never reachable from this live path). 18 trend gates on 30m/15m/5m, a pullback+confirmation state machine on 1m, ITM option contract selection (delta 0.65-0.80), 7.5%/15% premium target/stop, 15-minute max hold.",
    "Even with sizing enabled, fills are SIMULATED against live quotes. Placing a real options order would require explicitly calling Robinhood's place_option_order, which no code in this repo does anywhere.",
    "Why signal-only is the default (audit 2026-12-17): (1) the 0.50% premium cap needs ~$80k-160k of equity to afford one compliant contract and the account holds ~$1,000, so sizing returns Q=0 regardless; (2) the exit geometry puts the profit target ~2.1x further away than the technical stop, fixing break-even near 42.7% vs ~32% for a coin flip — the ~9-point edge the trend filter must supply has never been measured.",
    "The spec's 80% win-rate objective is unreachable by construction (a far target plus a near stop makes wins the minority outcome). The acceptance gate now derives break-even from realized win/loss magnitudes instead — see performanceAnalyzer.evaluateAcceptance.",
    "KNOWN BLOCKERS, unfixed: option-chain pagination is ignored so no tradeable strike is ever seen; 5m bars are fetched today-only so ADX/DMI cannot warm up before the 11:30 entry-window close; the per-candle guard is missing so the 5s poll re-processes the same 1m bar; and no 20-session volume store exists so RVOL gates always fail. Any one of these alone means NO_TRADE.",
    `Today (${todayEt}): ${ledger ? `E0 frozen at $${ledger.starting_equity.toFixed(2)}, realized net $${ledger.realized_net.toFixed(2)}, ${ledger.filled_entries_count} of 3 entries used.` : "no session data yet (hasn't ticked today, or is disabled)."} ${openPositions.length > 0 ? `${openPositions.length} setup(s) mid-lifecycle: ${openPositions.map((s) => `${s.symbol} ${s.direction > 0 ? "CALL" : "PUT"} (${s.state})`).join(", ")}.` : "No open position."}`,
    "If asked what's implemented vs. not here, answer from this summary — don't guess or search for it.",
  ];
  return `## MTTP v4.0 engine status\n${lines.join("\n")}`;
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
