import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

describe("getRobinhoodMcpServerConfig", () => {
  it("is always undefined while ROBINHOOD_READONLY_TOOL_NAMES is empty, even with a saved session", async () => {
    const { getDb } = await import("../../db/client.js");
    getDb().exec("DELETE FROM robinhood_oauth");

    const { saveClientRegistration, saveTokens } = await import("../../db/repositories/robinhoodOAuth.js");
    saveClientRegistration({ clientId: "c", redirectUri: "http://127.0.0.1:53682/callback", callbackPort: 53682 });
    saveTokens({ accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 100_000 });

    const { getRobinhoodMcpServerConfig, ROBINHOOD_READONLY_TOOL_NAMES } = await import("./tools.js");
    expect(ROBINHOOD_READONLY_TOOL_NAMES).toEqual([]); // documents the deliberate default
    expect(await getRobinhoodMcpServerConfig()).toBeUndefined();
  });
});
