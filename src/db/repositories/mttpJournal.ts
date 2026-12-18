import { getDb } from "../client.js";
import type { Direction, MttpSymbol } from "../../trading/mttp/types.js";

export interface MttpJournalRow {
  id: number;
  timestamp: number;
  session_date: string;
  symbol: string | null;
  direction: number | null;
  setup_id: string | null;
  event_type: string;
  payload_json: string;
}

/**
 * Append-only audit log (spec section 14) — every gate evaluation,
 * rejection, candidate emission, order event, and fill. `payload` is
 * serialized as-is; this table is deliberately schema-light so detail is
 * never lost to a rigid column set.
 */
export function logEvent(params: {
  sessionDate: string;
  eventType: string;
  symbol?: MttpSymbol;
  direction?: Direction;
  setupId?: string;
  payload: unknown;
}): void {
  getDb()
    .prepare(
      `INSERT INTO mttp_journal (timestamp, session_date, symbol, direction, setup_id, event_type, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Date.now(),
      params.sessionDate,
      params.symbol ?? null,
      params.direction ?? null,
      params.setupId ?? null,
      params.eventType,
      JSON.stringify(params.payload)
    );
}

export function listEventsForSession(sessionDate: string): MttpJournalRow[] {
  return getDb()
    .prepare(`SELECT * FROM mttp_journal WHERE session_date = ? ORDER BY id`)
    .all(sessionDate) as unknown as MttpJournalRow[];
}

export function listEventsForSetup(setupId: string): MttpJournalRow[] {
  return getDb().prepare(`SELECT * FROM mttp_journal WHERE setup_id = ? ORDER BY id`).all(setupId) as unknown as MttpJournalRow[];
}
