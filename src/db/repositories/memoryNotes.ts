import { getDb } from "../client.js";
import { DM_CONVERSATION_ID } from "./messages.js";

export interface MemoryNoteRow {
  id: number;
  ts: number;
  content: string;
  conversation_id: string | null;
  /** Human-readable channel name (e.g. "#trading"), or null for DMs/pre-migration rows. */
  conversation_name: string | null;
}

export function insertNote(params: { content: string; conversationId?: string; conversationName?: string }): number {
  const result = getDb()
    .prepare(`INSERT INTO memory_notes (ts, content, conversation_id, conversation_name) VALUES (?, ?, ?, ?)`)
    .run(Date.now(), params.content, params.conversationId ?? DM_CONVERSATION_ID, params.conversationName ?? null);
  return Number(result.lastInsertRowid);
}

/** Most recent notes for one conversation (a channel, or DMs), oldest first. */
export function listNotes(conversationId: string | undefined, limit = 20): MemoryNoteRow[] {
  const rows = getDb()
    .prepare(`SELECT * FROM memory_notes WHERE conversation_id = ? ORDER BY ts DESC LIMIT ?`)
    .all(conversationId ?? DM_CONVERSATION_ID, limit) as unknown as MemoryNoteRow[];
  return rows.reverse();
}

/**
 * Most recent notes across every server channel (never DMs), excluding one
 * conversation (the caller's own). Powers an "overview" channel's
 * cross-channel recap — see contextBuilder.ts and config.overviewChannelIds.
 */
export function listNotesAcrossChannels(excludeConversationId: string, limit = 30): MemoryNoteRow[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM memory_notes
       WHERE conversation_id IS NOT NULL AND conversation_id != ? AND conversation_id != ?
       ORDER BY ts DESC LIMIT ?`
    )
    .all(DM_CONVERSATION_ID, excludeConversationId, limit) as unknown as MemoryNoteRow[];
  return rows.reverse();
}
