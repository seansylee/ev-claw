import { DM_CONVERSATION_ID, getRecentMessages, type TriggerType } from "../db/repositories/messages.js";
import { listActiveTasks } from "../db/repositories/tasks.js";
import { listNotes } from "../db/repositories/memoryNotes.js";

const RECENT_MESSAGE_LIMIT = 25;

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
 * the channel's name and topic, active tasks, then the current trigger. This whole block becomes
 * the `prompt` string — ev-claw deliberately doesn't use SDK session resume
 * (see PLAN.md), so this function is the entire memory system.
 *
 * A future milestone still needs to append upcoming jobs/recent alerts and
 * preferences/notes — see PLAN.md "Memory -> context feed" for the target shape.
 */
export function buildContext(trigger: Trigger): string {
  const recent = getRecentMessages(trigger.channel?.conversationId, RECENT_MESSAGE_LIMIT);
  const activeTasks = listActiveTasks();
  const notes = listNotes(trigger.channel?.conversationId);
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
