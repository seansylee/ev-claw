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
}

export function insertMessage(params: {
  role: MessageRole;
  content: string;
  triggerType: TriggerType;
  discordMessageId?: string;
  conversationId?: string;
}): void {
  getDb()
    .prepare(
      `INSERT INTO messages (ts, role, content, trigger_type, discord_message_id, conversation_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      Date.now(),
      params.role,
      params.content,
      params.triggerType,
      params.discordMessageId ?? null,
      params.conversationId ?? null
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
