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

describe("robinhoodSession repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM robinhood_session");
  });

  it("has no session until one is created", async () => {
    const { getSession } = await import("./robinhoodSession.js");
    expect(getSession()).toBeUndefined();
  });

  it("ensureDeviceToken generates one once and reuses it on later calls", async () => {
    const { ensureDeviceToken } = await import("./robinhoodSession.js");

    const first = ensureDeviceToken();
    const second = ensureDeviceToken();

    expect(first).toBe(second);
    expect(first.length).toBeGreaterThan(0);
  });

  it("saveTokens persists tokens readable via getSession, keeping the device token stable", async () => {
    const { ensureDeviceToken, saveTokens, getSession } = await import("./robinhoodSession.js");

    const deviceToken = ensureDeviceToken();
    saveTokens({ accessToken: "access-1", refreshToken: "refresh-1", expiresAt: 123456 });

    const session = getSession();
    expect(session?.device_token).toBe(deviceToken);
    expect(session?.access_token).toBe("access-1");
    expect(session?.refresh_token).toBe("refresh-1");
    expect(session?.expires_at).toBe(123456);
  });

  it("saveTokens can be called before any ensureDeviceToken call (generates one implicitly)", async () => {
    const { saveTokens, getSession } = await import("./robinhoodSession.js");

    saveTokens({ accessToken: "a", refreshToken: "r", expiresAt: 1 });

    const session = getSession();
    expect(session?.device_token.length).toBeGreaterThan(0);
    expect(session?.access_token).toBe("a");
  });
});
