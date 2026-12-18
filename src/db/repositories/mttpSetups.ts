import { getDb } from "../client.js";
import type { Direction, MttpSymbol, SetupState } from "../../trading/mttp/types.js";

export interface MttpSetupRow {
  id: number;
  setup_id: string | null;
  session_date: string;
  symbol: MttpSymbol;
  direction: Direction;
  state: SetupState;
  state_started_at: number;
  last_processed_bar_time: string | null;
  trigger_id: string | null;
  pullback_high: number | null;
  pullback_low: number | null;
  pullback_bar_count: number | null;
  pullback_start_time: string | null;
  pullback_end_time: string | null;
  pullback_volume_ratio: number | null;
  pullback_volume_sum: number | null;
  pre_pullback_mean_volume: number | null;
  counter_ema_seen: number;
  confirmation_bar_index: number | null;
  ema_cross_seen: number;
  rsi_cross_seen: number;
  signal_close: number | null;
  signal_atr: number | null;
  signal_timestamp: string | null;
  entry_boundary: number | null;
  technical_stop: number | null;
  created_at: number;
  updated_at: number;
}

/**
 * The current (most recently created) setup row for a (symbol, direction,
 * session). Section 13's event loop always has exactly one such row per
 * (symbol, direction) per session once scanning has started for the day.
 */
export function getCurrentSetup(symbol: MttpSymbol, direction: Direction, sessionDate: string): MttpSetupRow | undefined {
  return getDb()
    .prepare(
      `SELECT * FROM mttp_setups WHERE symbol = ? AND direction = ? AND session_date = ? ORDER BY id DESC LIMIT 1`
    )
    .get(symbol, direction, sessionDate) as unknown as MttpSetupRow | undefined;
}

export function getSetupById(setupId: string): MttpSetupRow | undefined {
  return getDb().prepare(`SELECT * FROM mttp_setups WHERE setup_id = ?`).get(setupId) as unknown as MttpSetupRow | undefined;
}

/** Creates a fresh SCANNING row — called at session start, or after a prior setup reaches CLOSED/INVALIDATED. */
export function createScanningSetup(symbol: MttpSymbol, direction: Direction, sessionDate: string): MttpSetupRow {
  const now = Date.now();
  const result = getDb()
    .prepare(
      `INSERT INTO mttp_setups (symbol, direction, session_date, state, state_started_at, created_at, updated_at)
       VALUES (?, ?, ?, 'SCANNING', ?, ?, ?)`
    )
    .run(symbol, direction, sessionDate, now, now, now);
  return getDb().prepare(`SELECT * FROM mttp_setups WHERE id = ?`).get(Number(result.lastInsertRowid)) as unknown as MttpSetupRow;
}

/**
 * Generic field patch for the state machine to apply as it transitions.
 * `state_started_at` is bumped to now whenever `state` itself changes.
 */
export function updateSetup(id: number, patch: Partial<Omit<MttpSetupRow, "id" | "created_at">>): void {
  const current = getDb().prepare(`SELECT state FROM mttp_setups WHERE id = ?`).get(id) as { state: SetupState } | undefined;
  if (!current) throw new Error(`mttp_setups row ${id} not found`);

  const now = Date.now();
  const fields = { ...patch, updated_at: now };
  if (patch.state !== undefined && patch.state !== current.state) {
    fields.state_started_at = now;
  }

  const keys = Object.keys(fields);
  const assignments = keys.map((k) => `${k} = ?`).join(", ");
  const values = keys.map((k) => (fields as Record<string, unknown>)[k]) as Array<string | number | null>;
  getDb()
    .prepare(`UPDATE mttp_setups SET ${assignments} WHERE id = ?`)
    .run(...values, id);
}

export function listSetupsForSession(sessionDate: string): MttpSetupRow[] {
  return getDb()
    .prepare(`SELECT * FROM mttp_setups WHERE session_date = ? ORDER BY symbol, direction, id`)
    .all(sessionDate) as unknown as MttpSetupRow[];
}

/** Spec section 7.1: no new setup can arm while ANY (symbol, direction) has an order or open position. */
export function hasAnyOrderOrPosition(sessionDate: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM mttp_setups WHERE session_date = ? AND state IN ('ENTRY_PENDING', 'POSITION_OPEN', 'EXIT_PENDING') LIMIT 1`
    )
    .get(sessionDate);
  return row !== undefined;
}

/**
 * Same lock, excluding one row's own id — for re-checking gates on a setup
 * that is ITSELF the pending order/position. Using `hasAnyOrderOrPosition`
 * there would always be true because of the row's own state, making it
 * self-cancel immediately once pending — not the intent of the lock.
 */
export function hasAnyOtherOrderOrPosition(sessionDate: string, excludeId: number): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM mttp_setups WHERE session_date = ? AND id != ? AND state IN ('ENTRY_PENDING', 'POSITION_OPEN', 'EXIT_PENDING') LIMIT 1`
    )
    .get(sessionDate, excludeId);
  return row !== undefined;
}
