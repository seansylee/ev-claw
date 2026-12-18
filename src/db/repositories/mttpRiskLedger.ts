import { getDb } from "../client.js";

export interface MttpRiskLedgerRow {
  id: number;
  session_date: string;
  starting_equity: number;
  realized_net: number;
  filled_entries_count: number;
  consecutive_net_losses: number;
  updated_at: number;
}

/**
 * Spec section 10: E0 is frozen once per session at the start of the
 * regular session and never changes afterward, regardless of later
 * deposits/withdrawals. Returns the existing row if one already exists for
 * this session (freezing is idempotent — calling this again mid-session
 * must NOT re-freeze E0 to a new value).
 */
export function freezeStartingEquityIfAbsent(sessionDate: string, startingEquity: number): MttpRiskLedgerRow {
  const existing = getLedger(sessionDate);
  if (existing) return existing;

  const now = Date.now();
  getDb()
    .prepare(
      `INSERT INTO mttp_risk_ledger (session_date, starting_equity, realized_net, filled_entries_count, consecutive_net_losses, updated_at)
       VALUES (?, ?, 0, 0, 0, ?)`
    )
    .run(sessionDate, startingEquity, now);
  return getLedger(sessionDate) as MttpRiskLedgerRow;
}

export function getLedger(sessionDate: string): MttpRiskLedgerRow | undefined {
  return getDb().prepare(`SELECT * FROM mttp_risk_ledger WHERE session_date = ?`).get(sessionDate) as unknown as
    | MttpRiskLedgerRow
    | undefined;
}

export function incrementFilledEntries(sessionDate: string): void {
  getDb()
    .prepare(`UPDATE mttp_risk_ledger SET filled_entries_count = filled_entries_count + 1, updated_at = ? WHERE session_date = ?`)
    .run(Date.now(), sessionDate);
}

/**
 * Applies one closed trade's net P/L to the day's realized total, and
 * updates the consecutive-net-losses streak: a strictly positive net trade
 * resets it to 0, a strictly negative net trade increments it, and a flat
 * (exactly zero) trade leaves it unchanged (spec section 10).
 */
export function applyClosedTrade(sessionDate: string, netPnl: number): void {
  const ledger = getLedger(sessionDate);
  if (!ledger) throw new Error(`mttp_risk_ledger has no row for session ${sessionDate} — freeze E0 first`);

  const nextStreak = netPnl > 0 ? 0 : netPnl < 0 ? ledger.consecutive_net_losses + 1 : ledger.consecutive_net_losses;
  getDb()
    .prepare(
      `UPDATE mttp_risk_ledger SET realized_net = realized_net + ?, consecutive_net_losses = ?, updated_at = ? WHERE session_date = ?`
    )
    .run(netPnl, nextStreak, Date.now(), sessionDate);
}
