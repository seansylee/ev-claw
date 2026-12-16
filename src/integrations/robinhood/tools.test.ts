import { beforeAll, beforeEach, describe, expect, it } from "vitest";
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

// Every mutating verb excluded by hand when populating ROBINHOOD_READONLY_TOOL_NAMES
// (see its own comment) — cross-checked here so the allowlist can't silently grow
// to include a trade-placement or other mutating tool without this test catching it.
const MUTATING_PREFIXES = [
  "place_",
  "cancel_",
  "create_",
  "update_",
  "delete_",
  "add_",
  "remove_",
  "follow_",
  "unfollow_",
  "exercise_",
  "mark_",
  "decline_",
];

describe("ROBINHOOD_READONLY_TOOL_NAMES", () => {
  it("contains no tool matching a known mutating verb prefix", async () => {
    const { ROBINHOOD_READONLY_TOOL_NAMES } = await import("./tools.js");

    for (const name of ROBINHOOD_READONLY_TOOL_NAMES) {
      const bareName = name.replace("mcp__robinhood__", "");
      for (const prefix of MUTATING_PREFIXES) {
        expect(bareName.startsWith(prefix), `${name} matches excluded prefix "${prefix}"`).toBe(false);
      }
    }
  });

  it("every entry is namespaced under mcp__robinhood__", async () => {
    const { ROBINHOOD_READONLY_TOOL_NAMES } = await import("./tools.js");
    for (const name of ROBINHOOD_READONLY_TOOL_NAMES) {
      expect(name.startsWith("mcp__robinhood__")).toBe(true);
    }
  });
});

describe("getRobinhoodMcpServerConfig", () => {
  beforeEach(async () => {
    const { getDb } = await import("../../db/client.js");
    getDb().exec("DELETE FROM robinhood_oauth");
  });

  it("is undefined when no session has ever been saved, even with a non-empty allowlist", async () => {
    const { getRobinhoodMcpServerConfig, ROBINHOOD_READONLY_TOOL_NAMES } = await import("./tools.js");
    expect(ROBINHOOD_READONLY_TOOL_NAMES.length).toBeGreaterThan(0); // sanity: this test only means something if non-empty
    expect(await getRobinhoodMcpServerConfig()).toBeUndefined();
  });

  it("returns an http MCP config with a bearer token once a session exists", async () => {
    const { saveClientRegistration, saveTokens } = await import("../../db/repositories/robinhoodOAuth.js");
    saveClientRegistration({ clientId: "c", redirectUri: "http://127.0.0.1:53682/callback", callbackPort: 53682 });
    saveTokens({ accessToken: "real-token", refreshToken: "r", expiresAt: Date.now() + 100_000 });

    const { getRobinhoodMcpServerConfig, ROBINHOOD_MCP_URL } = await import("./tools.js");
    const config = await getRobinhoodMcpServerConfig();

    expect(config?.type).toBe("http");
    expect(config?.url).toBe(ROBINHOOD_MCP_URL);
    expect(config?.headers.Authorization).toBe("Bearer real-token");
  });
});

describe("getRobinhoodAllowedToolNames (EV_CLAW_AUTO_TRADING_ENABLED unset/false, this file's default)", () => {
  it("returns only the read-only tools — never a trading tool — while the master switch is off", async () => {
    const { getRobinhoodAllowedToolNames, ROBINHOOD_READONLY_TOOL_NAMES, ROBINHOOD_TRADING_TOOL_NAMES } =
      await import("./tools.js");

    const allowed = getRobinhoodAllowedToolNames();

    expect(allowed).toEqual(ROBINHOOD_READONLY_TOOL_NAMES);
    for (const tradingTool of ROBINHOOD_TRADING_TOOL_NAMES) {
      expect(allowed).not.toContain(tradingTool);
    }
  });
});
