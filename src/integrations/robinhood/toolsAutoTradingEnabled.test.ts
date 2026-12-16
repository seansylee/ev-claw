import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// config.autoTradingEnabled is read once from env at module load, so this
// lives in its own file (fresh module registry per test file — see
// queue.test.ts) with EV_CLAW_AUTO_TRADING_ENABLED set before anything
// imports config.js, rather than sharing tools.test.ts's cache where the
// switch is off by default.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
  process.env.EV_CLAW_AUTO_TRADING_ENABLED = "true";
});

describe("getRobinhoodAllowedToolNames with the master switch on", () => {
  it("includes both the read-only and trading tool sets", async () => {
    const { getRobinhoodAllowedToolNames, ROBINHOOD_READONLY_TOOL_NAMES, ROBINHOOD_TRADING_TOOL_NAMES } =
      await import("./tools.js");

    const allowed = getRobinhoodAllowedToolNames();

    for (const name of ROBINHOOD_READONLY_TOOL_NAMES) expect(allowed).toContain(name);
    for (const name of ROBINHOOD_TRADING_TOOL_NAMES) expect(allowed).toContain(name);
  });
});
