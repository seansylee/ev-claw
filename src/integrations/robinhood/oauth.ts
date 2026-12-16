/**
 * OAuth 2.1 + PKCE + Dynamic Client Registration (RFC 7591) against
 * Robinhood's OFFICIAL Trading MCP server — a real, documented integration
 * (robinhood.com/us/en/support/articles/agentic-trading-overview/), not a
 * reverse-engineered one. The exact endpoints below were confirmed live by
 * probing the server's own metadata (see PLAN.md for the raw responses):
 *
 *   - POST https://agent.robinhood.com/mcp/trading (no auth) -> 401 with
 *     `WWW-Authenticate: Bearer resource_metadata="<protected-resource-url>"`
 *   - GET <protected-resource-url> -> { authorization_servers: [...], resource, scopes_supported }
 *   - GET <issuer>/.well-known/oauth-authorization-server/mcp/trading ->
 *     { authorization_endpoint, registration_endpoint, token_endpoint,
 *       token_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"] }
 *   - POST <registration_endpoint> with {redirect_uris, token_endpoint_auth_method:
 *     "none", grant_types, response_types} -> { client_id, redirect_uris, ... }
 *     (confirmed working live — see PLAN.md).
 *
 * The actual authorization_code token EXCHANGE (and refresh) below follow
 * the OAuth 2.1 standard (form-urlencoded body, same field names as RFC 6749)
 * but have NOT been exercised against a live `code` — that requires a real
 * user login, which only Sean can do. Treat the exchange/refresh functions
 * as "standards-compliant, not yet proven against this specific server"
 * until a real login succeeds.
 */
import { randomBytes, createHash } from "node:crypto";

const RESOURCE_URL = "https://agent.robinhood.com/mcp/trading";

export interface AuthServerMetadata {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  resource: string;
}

export class RobinhoodOAuthError extends Error {}

/** Discovers the auth server's endpoints by following the 401 challenge chain described above. */
export async function discoverMetadata(): Promise<AuthServerMetadata> {
  const probe = await fetch(RESOURCE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });
  const challenge = probe.headers.get("www-authenticate");
  const resourceMetadataUrl = challenge?.match(/resource_metadata="([^"]+)"/)?.[1];
  if (!resourceMetadataUrl) {
    throw new RobinhoodOAuthError("Robinhood's MCP endpoint didn't return the expected WWW-Authenticate challenge");
  }

  const resourceMeta = (await fetch(resourceMetadataUrl).then((r) => r.json())) as {
    authorization_servers?: string[];
    resource?: string;
  };
  const issuer = resourceMeta.authorization_servers?.[0];
  if (!issuer) {
    throw new RobinhoodOAuthError("Protected resource metadata was missing authorization_servers");
  }

  // RFC 8414: insert /.well-known/oauth-authorization-server before the issuer's path.
  const issuerUrl = new URL(issuer);
  const authMetaUrl = `${issuerUrl.origin}/.well-known/oauth-authorization-server${issuerUrl.pathname}`;
  const authMeta = (await fetch(authMetaUrl).then((r) => r.json())) as {
    authorization_endpoint?: string;
    token_endpoint?: string;
    registration_endpoint?: string;
  };
  if (!authMeta.authorization_endpoint || !authMeta.token_endpoint || !authMeta.registration_endpoint) {
    throw new RobinhoodOAuthError("Authorization server metadata was missing a required endpoint");
  }

  return {
    authorizationEndpoint: authMeta.authorization_endpoint,
    tokenEndpoint: authMeta.token_endpoint,
    registrationEndpoint: authMeta.registration_endpoint,
    resource: resourceMeta.resource ?? RESOURCE_URL,
  };
}

/** RFC 7591 dynamic client registration — a public client, no secret, bound to a loopback redirect. */
export async function registerClient(
  metadata: AuthServerMetadata,
  redirectUri: string
): Promise<{ clientId: string }> {
  const res = await fetch(metadata.registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_name: "ev-claw",
    }),
  });
  if (!res.ok) {
    throw new RobinhoodOAuthError(`Client registration failed with HTTP ${res.status}`);
  }
  const json = (await res.json()) as { client_id?: string };
  if (!json.client_id) {
    throw new RobinhoodOAuthError("Registration response was missing client_id");
  }
  return { clientId: json.client_id };
}

export interface Pkce {
  verifier: string;
  challenge: string;
}

/** PKCE (RFC 7636) S256 code verifier/challenge pair — the only method Robinhood's server advertises. */
export function generatePkce(): Pkce {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function generateState(): string {
  return randomBytes(16).toString("base64url");
}

export function buildAuthorizationUrl(
  metadata: AuthServerMetadata,
  params: { clientId: string; redirectUri: string; state: string; codeChallenge: string }
): string {
  const url = new URL(metadata.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("scope", "internal");
  url.searchParams.set("resource", metadata.resource);
  return url.toString();
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function postToken(tokenEndpoint: string, body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !json.access_token) {
    throw new RobinhoodOAuthError(json.error_description ?? json.error ?? `Token request failed with HTTP ${res.status}`);
  }
  return json;
}

export async function exchangeCodeForTokens(
  metadata: AuthServerMetadata,
  params: { clientId: string; redirectUri: string; code: string; codeVerifier: string }
): Promise<{ accessToken: string; refreshToken: string; expiresAt: number }> {
  const json = await postToken(metadata.tokenEndpoint, {
    grant_type: "authorization_code",
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    code: params.code,
    code_verifier: params.codeVerifier,
  });
  return tokensFrom(json);
}

export async function refreshTokens(
  metadata: AuthServerMetadata,
  params: { clientId: string; refreshToken: string }
): Promise<{ accessToken: string; refreshToken: string; expiresAt: number }> {
  const json = await postToken(metadata.tokenEndpoint, {
    grant_type: "refresh_token",
    client_id: params.clientId,
    refresh_token: params.refreshToken,
  });
  return tokensFrom(json);
}

function tokensFrom(json: TokenResponse): { accessToken: string; refreshToken: string; expiresAt: number } {
  if (!json.access_token || !json.refresh_token || !json.expires_in) {
    throw new RobinhoodOAuthError("Token response was missing access_token/refresh_token/expires_in");
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  };
}

/** True once `expiresAt` (unix ms) is within `skewMs` of now, or already past. */
export function isTokenExpired(expiresAt: number | null, now: number, skewMs = 60_000): boolean {
  if (expiresAt === null) return true;
  return now >= expiresAt - skewMs;
}
