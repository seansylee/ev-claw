import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Env vars must be set before config.ts (transitively imported by db/client.ts)
// evaluates, since it fail-fasts on missing required vars. Dynamic imports
// below ensure that ordering.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

describe("robinhoodOAuth repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM robinhood_oauth");
  });

  it("has no row until something is saved", async () => {
    const { getRobinhoodOAuth } = await import("./robinhoodOAuth.js");
    expect(getRobinhoodOAuth()).toBeUndefined();
  });

  it("persists a client registration, readable via getRobinhoodOAuth", async () => {
    const { saveClientRegistration, getRobinhoodOAuth } = await import("./robinhoodOAuth.js");

    saveClientRegistration({ clientId: "client-1", redirectUri: "http://127.0.0.1:53682/callback", callbackPort: 53682 });

    const row = getRobinhoodOAuth();
    expect(row?.client_id).toBe("client-1");
    expect(row?.redirect_uri).toBe("http://127.0.0.1:53682/callback");
    expect(row?.callback_port).toBe(53682);
  });

  it("persists tokens independently of the client registration", async () => {
    const { saveClientRegistration, saveTokens, getRobinhoodOAuth } = await import("./robinhoodOAuth.js");

    saveClientRegistration({ clientId: "client-1", redirectUri: "http://127.0.0.1:53682/callback", callbackPort: 53682 });
    saveTokens({ accessToken: "access-1", refreshToken: "refresh-1", expiresAt: 123456 });

    const row = getRobinhoodOAuth();
    expect(row?.client_id).toBe("client-1"); // untouched by saveTokens
    expect(row?.access_token).toBe("access-1");
    expect(row?.refresh_token).toBe("refresh-1");
    expect(row?.expires_at).toBe(123456);
  });

  it("saveTokens works even before any client registration exists", async () => {
    const { saveTokens, getRobinhoodOAuth } = await import("./robinhoodOAuth.js");

    saveTokens({ accessToken: "a", refreshToken: "r", expiresAt: 1 });

    expect(getRobinhoodOAuth()?.access_token).toBe("a");
  });
});
