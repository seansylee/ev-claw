-- Singleton row (enforced by the id=1 check) holding the Robinhood OAuth
-- session, so a restart doesn't require re-authenticating (including MFA)
-- every time. device_token is a stable per-"device" UUID Robinhood's login
-- flow expects to see consistently across requests; generated once by
-- scripts/robinhood-login.ts and reused forever after.
CREATE TABLE IF NOT EXISTS robinhood_session (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  device_token TEXT NOT NULL,
  access_token TEXT,
  refresh_token TEXT,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);
