import { getDb } from "../client.js";

export interface RobinhoodOAuthRow {
  id: 1;
  client_id: string | null;
  redirect_uri: string | null;
  callback_port: number | null;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: number | null;
  updated_at: number;
}

function ensureRow(): void {
  getDb()
    .prepare(`INSERT INTO robinhood_oauth (id, updated_at) VALUES (1, ?) ON CONFLICT(id) DO NOTHING`)
    .run(Date.now());
}

export function getRobinhoodOAuth(): RobinhoodOAuthRow | undefined {
  return getDb().prepare(`SELECT * FROM robinhood_oauth WHERE id = 1`).get() as
    | RobinhoodOAuthRow
    | undefined;
}

/** Persists the result of a one-time dynamic client registration, reused on every future login. */
export function saveClientRegistration(params: { clientId: string; redirectUri: string; callbackPort: number }): void {
  ensureRow();
  getDb()
    .prepare(
      `UPDATE robinhood_oauth SET client_id = ?, redirect_uri = ?, callback_port = ?, updated_at = ? WHERE id = 1`
    )
    .run(params.clientId, params.redirectUri, params.callbackPort, Date.now());
}

export function saveTokens(params: { accessToken: string; refreshToken: string; expiresAt: number }): void {
  ensureRow();
  getDb()
    .prepare(
      `UPDATE robinhood_oauth SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = ? WHERE id = 1`
    )
    .run(params.accessToken, params.refreshToken, params.expiresAt, Date.now());
}
