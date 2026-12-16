/**
 * Robinhood has no official public trading/data API. This client talks to
 * the same private endpoints Robinhood's own mobile app uses, in the same
 * way long-standing open-source projects (e.g. Python's `robin_stocks`) do —
 * CLIENT_ID below is the same public OAuth client id those projects use
 * (it's Robinhood's mobile app's id, not a secret of ours). This is a
 * documented but UNOFFICIAL integration: Robinhood's Terms of Service
 * prohibit unauthorized automated access, endpoints can change without
 * notice, and MFA/device-verification flows are not guaranteed to keep
 * working. See PLAN.md for the full disclosure. READ-ONLY by design — no
 * order-placement endpoints are implemented here.
 *
 * Endpoint shapes below are based on widely-documented reverse-engineering
 * (not verified against a live account from this environment — there are no
 * real credentials here to test with). Expect to adjust field names/paths
 * once this is actually run against a real login; Robinhood has changed
 * these paths before.
 */
import { ensureDeviceToken, getSession, saveTokens } from "../../db/repositories/robinhoodSession.js";

const BASE_URL = "https://api.robinhood.com";
const CLIENT_ID = "c82SH0WZOsabOXGP2sxqcj34FxkvfnWRZBKlBjFS";

export class RobinhoodAuthError extends Error {}
export class RobinhoodMfaRequiredError extends Error {
  constructor(public readonly mfaType: string | undefined) {
    super("Robinhood requires an MFA code to complete login");
  }
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  mfa_required?: boolean;
  mfa_type?: string;
  detail?: string;
}

/** True once `expiresAt` (unix ms) is within `skewMs` of now, or already past. */
export function isTokenExpired(expiresAt: number | null, now: number, skewMs = 60_000): boolean {
  if (expiresAt === null) return true;
  return now >= expiresAt - skewMs;
}

async function requestToken(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${BASE_URL}/oauth2/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok && !json.mfa_required) {
    throw new RobinhoodAuthError(json.detail ?? `Robinhood login failed with HTTP ${res.status}`);
  }
  return json;
}

/**
 * Logs in with username/password. If Robinhood demands an MFA code and none
 * was given, throws RobinhoodMfaRequiredError — the caller (the login
 * script) should prompt for the code and call this again with mfaCode set.
 * On success, persists the resulting tokens via robinhoodSession.
 */
export async function login(username: string, password: string, mfaCode?: string): Promise<void> {
  const deviceToken = ensureDeviceToken();
  const body: Record<string, string> = {
    grant_type: "password",
    scope: "internal",
    client_id: CLIENT_ID,
    device_token: deviceToken,
    username,
    password,
  };
  if (mfaCode) body.mfa_code = mfaCode;

  const json = await requestToken(body);

  if (json.mfa_required && !json.access_token) {
    throw new RobinhoodMfaRequiredError(json.mfa_type);
  }
  if (!json.access_token || !json.refresh_token || !json.expires_in) {
    throw new RobinhoodAuthError("Robinhood login response was missing expected token fields");
  }

  saveTokens({
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  });
}

async function refresh(): Promise<string> {
  const session = getSession();
  if (!session?.refresh_token) {
    throw new RobinhoodAuthError("No Robinhood session on file — run scripts/robinhood-login.ts first");
  }

  const json = await requestToken({
    grant_type: "refresh_token",
    scope: "internal",
    client_id: CLIENT_ID,
    device_token: session.device_token,
    refresh_token: session.refresh_token,
  });

  if (!json.access_token || !json.refresh_token || !json.expires_in) {
    throw new RobinhoodAuthError("Robinhood token refresh response was missing expected token fields");
  }

  saveTokens({
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  });
  return json.access_token;
}

/** Returns a valid access token, refreshing first if it's expired (or about to be). */
async function getAccessToken(): Promise<string> {
  const session = getSession();
  if (!session?.access_token) {
    throw new RobinhoodAuthError("No Robinhood session on file — run scripts/robinhood-login.ts first");
  }
  if (isTokenExpired(session.expires_at, Date.now())) {
    return refresh();
  }
  return session.access_token;
}

async function authorizedGet(path: string): Promise<unknown> {
  const token = await getAccessToken();
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new RobinhoodAuthError(`Robinhood request to ${path} failed with HTTP ${res.status}`);
  }
  return res.json();
}

// --- Read-only data access. Shapes are best-effort; see file header. ---

export interface PortfolioSummary {
  equity: string;
  buyingPower: string;
  cash: string;
}

export async function getPortfolio(): Promise<PortfolioSummary> {
  const accounts = (await authorizedGet("/accounts/")) as { results?: Array<Record<string, string>> };
  const account = accounts.results?.[0];
  if (!account) throw new RobinhoodAuthError("No Robinhood account found on this login");

  const portfolio = (await authorizedGet(`/accounts/${account.account_number}/portfolio/`)) as Record<
    string,
    string
  >;

  return {
    equity: portfolio.equity ?? "unknown",
    buyingPower: account.buying_power ?? "unknown",
    cash: account.cash ?? portfolio.withdrawable_amount ?? "unknown",
  };
}

export interface Position {
  symbol: string;
  quantity: string;
  averageBuyPrice: string;
}

export async function getPositions(): Promise<Position[]> {
  const data = (await authorizedGet("/positions/?nonzero=true")) as {
    results?: Array<{ instrument: string; quantity: string; average_buy_price: string }>;
  };
  const results = data.results ?? [];

  // Robinhood's position objects reference an "instrument" URL rather than
  // inlining the ticker symbol — each position needs a follow-up lookup.
  const positions = await Promise.all(
    results.map(async (p) => {
      const instrument = (await fetch(p.instrument).then((r) => r.json())) as { symbol?: string };
      return {
        symbol: instrument.symbol ?? "UNKNOWN",
        quantity: p.quantity,
        averageBuyPrice: p.average_buy_price,
      };
    })
  );
  return positions;
}

export async function getWatchlistSymbols(): Promise<string[]> {
  const data = (await authorizedGet("/watchlists/Default/")) as {
    results?: Array<{ instrument: string }>;
  };
  const results = data.results ?? [];
  const symbols = await Promise.all(
    results.map(async (item) => {
      const instrument = (await fetch(item.instrument).then((r) => r.json())) as { symbol?: string };
      return instrument.symbol ?? "UNKNOWN";
    })
  );
  return symbols;
}

export interface Quote {
  symbol: string;
  lastPrice: string;
  previousClose: string;
}

export async function getQuote(symbol: string): Promise<Quote> {
  const data = (await authorizedGet(`/quotes/${encodeURIComponent(symbol.toUpperCase())}/`)) as Record<
    string,
    string
  >;
  return {
    symbol: data.symbol ?? symbol.toUpperCase(),
    lastPrice: data.last_trade_price ?? "unknown",
    previousClose: data.previous_close ?? "unknown",
  };
}
