import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Only the gating logic is tested here — anything past the gates calls
// Robinhood over the network (via mcpClient.ts's global fetch), which this
// suite deliberately doesn't mock, consistent with the project's testing
// philosophy of verifying live integrations live, not through mocks.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

describe("runTradingScan gating (EV_CLAW_AUTO_TRADING_ENABLED unset/false, this file's default)", () => {
  it("is always skipped while the master switch is off, any time of day", async () => {
    const { runTradingScan } = await import("./tradingScanJob.js");
    // A time that would otherwise be squarely inside market hours/entry window.
    const duringEntryWindow = new Date(Date.UTC(2026, 0, 14, 15, 0, 0)); // 10:00 AM ET
    const result = await runTradingScan(duringEntryWindow);
    expect(result).toEqual({ status: "skipped", summary: "auto trading disabled" });
  });
});
