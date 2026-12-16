-- Singleton row for the official Robinhood Trading MCP's OAuth 2.1 + PKCE +
-- Dynamic Client Registration flow (see integrations/robinhood/oauth.ts).
-- client_id/redirect_uri/port come from a one-time dynamic registration with
-- Robinhood's authorization server and are reused on every subsequent login;
-- the token fields are refreshed as needed. No client secret — it's a public
-- client (token_endpoint_auth_method: "none"), confirmed via Robinhood's own
-- authorization server metadata.
CREATE TABLE IF NOT EXISTS robinhood_oauth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  client_id TEXT,
  redirect_uri TEXT,
  callback_port INTEGER,
  access_token TEXT,
  refresh_token TEXT,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);
