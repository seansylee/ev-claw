import { getDb } from "../client.js";
import { DM_CONVERSATION_ID } from "./messages.js";

export interface MemoryNoteRow {
  id: number;
  ts: number;
  content: string;
  conversation_id: string | null;
}

export function insertNote(params: { content: string; conversationId?: string }): number {
  const result = getDb()
    .prepare(`INSERT INTO memory_notes (ts, content, conversation_id) VALUES (?, ?, ?)`)
    .run(Date.now(), params.content, params.conversationId ?? DM_CONVERSATION_ID);
  return Number(result.lastInsertRowid);
}

/** Most recent notes for one conversation (a channel, or DMs), oldest first. */
export function listNotes(conversationId: string | undefined, limit = 20): MemoryNoteRow[] {
  const rows = getDb()
    .prepare(`SELECT * FROM memory_notes WHERE conversation_id = ? ORDER BY ts DESC LIMIT ?`)
    .all(conversationId ?? DM_CONVERSATION_ID, limit) as unknown as MemoryNoteRow[];
  return rows.reverse();
}
