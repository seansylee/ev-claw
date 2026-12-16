import { getDb } from "../client.js";

export type MessageRole = "user" | "assistant" | "system_event";
export type TriggerType = "chat" | "cron" | "watchdog" | "task_step";

/** Conversation key for the owner's DMs. Server channels/threads use their Discord channel id. */
export const DM_CONVERSATION_ID = "dm";

export interface MessageRow {
  id: number;
  ts: number;
  role: MessageRole;
  content: string;
  trigger_type: TriggerType;
  discord_message_id: string | null;
  /** Discord channel id, DM_CONVERSATION_ID, or null for background turns (and pre-channel history). */
  conversation_id: string | null;
  /** Human-readable channel name (e.g. "#trading"), or null for DMs/pre-migration rows. */
  conversation_name: string | null;
}

export function insertMessage(params: {
  role: MessageRole;
  content: string;
  triggerType: TriggerType;
  discordMessageId?: string;
  conversationId?: string;
  conversationName?: string;
}): void {
  getDb()
    .prepare(
      `INSERT INTO messages (ts, role, content, trigger_type, discord_message_id, conversation_id, conversation_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Date.now(),
      params.role,
      params.content,
      params.triggerType,
      params.discordMessageId ?? null,
      params.conversationId ?? null,
      params.conversationName ?? null
    );
}

/**
 * Returns the most recent `limit` messages of one conversation, oldest first.
 *
 * A server channel's conversation is just that channel's rows. The DM
 * conversation (and background turns, which have no channel) also includes
 * the NULL-keyed rows: background jobs report to the owner by DM, so those
 * alerts and task updates belong in the DM history.
 */
export function getRecentMessages(conversationId: string | undefined, limit = 25): MessageRow[] {
  const db = getDb();
  const isHome = conversationId === undefined || conversationId === DM_CONVERSATION_ID;
  const rows = (
    isHome
      ? db
          .prepare(
            `SELECT * FROM messages WHERE conversation_id = ? OR conversation_id IS NULL ORDER BY ts DESC, id DESC LIMIT ?`
          )
          .all(DM_CONVERSATION_ID, limit)
      : db
          .prepare(`SELECT * FROM messages WHERE conversation_id = ? ORDER BY ts DESC, id DESC LIMIT ?`)
          .all(conversationId, limit)
  ) as unknown as MessageRow[];
  return rows.reverse();
}

/**
 * Most recent messages across every server channel (never DMs), excluding
 * one conversation (the caller's own — it already has its own "Recent
 * conversation" section). Powers an "overview" channel's cross-channel
 * recap — see contextBuilder.ts and config.overviewChannelIds.
 */
export function getRecentMessagesAcrossChannels(excludeConversationId: string, limit = 40): MessageRow[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM messages
       WHERE conversation_id IS NOT NULL AND conversation_id != ? AND conversation_id != ?
       ORDER BY ts DESC, id DESC LIMIT ?`
    )
    .all(DM_CONVERSATION_ID, excludeConversationId, limit) as unknown as MessageRow[];
  return rows.reverse();
}
