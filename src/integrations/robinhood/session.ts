import { getRobinhoodOAuth, saveClientRegistration, saveTokens } from "../../db/repositories/robinhoodOAuth.js";
import {
  discoverMetadata,
  isTokenExpired,
  refreshTokens,
  registerClient,
  RobinhoodOAuthError,
  type AuthServerMetadata,
} from "./oauth.js";

/**
 * Registers a dynamic OAuth client once and reuses it forever after — see
 * robinhood-oauth-login.ts for the one-time interactive flow that uses this.
 * Re-registers if the requested port ever changes (shouldn't normally
 * happen; EV_CLAW_ROBINHOOD_CALLBACK_PORT is meant to stay fixed).
 */
export async function ensureClientRegistration(
  callbackPort: number
): Promise<{ clientId: string; redirectUri: string; metadata: AuthServerMetadata }> {
  const metadata = await discoverMetadata();
  const existing = getRobinhoodOAuth();
  if (existing?.client_id && existing.redirect_uri && existing.callback_port === callbackPort) {
    return { clientId: existing.client_id, redirectUri: existing.redirect_uri, metadata };
  }

  const redirectUri = `http://127.0.0.1:${callbackPort}/callback`;
  const { clientId } = await registerClient(metadata, redirectUri);
  saveClientRegistration({ clientId, redirectUri, callbackPort });
  return { clientId, redirectUri, metadata };
}

/**
 * Returns a valid bearer token for the Robinhood Trading MCP, refreshing
 * first if needed. Throws RobinhoodOAuthError if no one has ever completed
 * scripts/robinhood-oauth-login.ts.
 */
export async function getValidAccessToken(): Promise<string> {
  const session = getRobinhoodOAuth();
  if (!session?.access_token || !session.refresh_token || !session.client_id) {
    throw new RobinhoodOAuthError("No Robinhood session on file — run scripts/robinhood-oauth-login.ts first");
  }

  if (!isTokenExpired(session.expires_at, Date.now())) {
    return session.access_token;
  }

  const metadata = await discoverMetadata();
  const refreshed = await refreshTokens(metadata, { clientId: session.client_id, refreshToken: session.refresh_token });
  saveTokens(refreshed);
  return refreshed.accessToken;
}

/** Whether a Robinhood session has ever been established (does not check expiry). */
export function hasRobinhoodSession(): boolean {
  const session = getRobinhoodOAuth();
  return Boolean(session?.access_token && session.refresh_token);
}
