import { randomUUID } from "node:crypto";
import { getDb } from "../client.js";

export interface RobinhoodSessionRow {
  id: 1;
  device_token: string;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: number | null;
  updated_at: number;
}

export function getSession(): RobinhoodSessionRow | undefined {
  return getDb().prepare(`SELECT * FROM robinhood_session WHERE id = 1`).get() as
    | RobinhoodSessionRow
    | undefined;
}

/** Returns the stable device_token, generating and persisting one on first use. */
export function ensureDeviceToken(): string {
  const existing = getSession();
  if (existing) return existing.device_token;

  const deviceToken = randomUUID();
  getDb()
    .prepare(`INSERT INTO robinhood_session (id, device_token, updated_at) VALUES (1, ?, ?)`)
    .run(deviceToken, Date.now());
  return deviceToken;
}

export function saveTokens(params: { accessToken: string; refreshToken: string; expiresAt: number }): void {
  ensureDeviceToken(); // guarantees the singleton row exists before this UPDATE
  getDb()
    .prepare(
      `UPDATE robinhood_session SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = ? WHERE id = 1`
    )
    .run(params.accessToken, params.refreshToken, params.expiresAt, Date.now());
}
