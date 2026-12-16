import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// config.autoTradingEnabled is read once from env at module load, so this
// lives in its own file (fresh module registry per test file — see
// queue.test.ts) with EV_CLAW_AUTO_TRADING_ENABLED set before anything
// imports config.js.
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
  process.env.EV_CLAW_AUTO_TRADING_ENABLED = "true";
});

describe("runTradingScan gating with the master switch on", () => {
  beforeEach(async () => {
    const { getDb } = await import("../db/client.js");
    getDb().exec("DELETE FROM trading_state");
  });

  it("is skipped outside market hours, without touching the DB or network", async () => {
    const { runTradingScan } = await import("./tradingScanJob.js");
    const middleOfTheNight = new Date(Date.UTC(2026, 0, 14, 8, 0, 0)); // 3:00 AM ET
    expect(await runTradingScan(middleOfTheNight)).toEqual({ status: "skipped", summary: "outside market hours" });
  });

  it("is skipped on a weekend even during would-be market hours", async () => {
    const { runTradingScan } = await import("./tradingScanJob.js");
    // Find a Saturday at 15:00 UTC (10:00 EST).
    let saturday = new Date(Date.UTC(2026, 0, 17, 15, 0, 0));
    while (saturday.getUTCDay() !== 6) saturday = new Date(saturday.getTime() + 24 * 60 * 60 * 1000);
    expect(await runTradingScan(saturday)).toEqual({ status: "skipped", summary: "outside market hours" });
  });

  it("is skipped outside the entry window when no position is open (before the entry window opens)", async () => {
    const { runTradingScan } = await import("./tradingScanJob.js");
    const nineForty = new Date(Date.UTC(2026, 0, 14, 14, 40, 0)); // 9:40 AM ET — market open but before 10:00
    expect(await runTradingScan(nineForty)).toEqual({ status: "skipped", summary: "outside entry window" });
  });

  it("is skipped once the daily trade count is reached, without reaching for market data", async () => {
    const { runTradingScan } = await import("./tradingScanJob.js");
    const { incrementTradesToday } = await import("../db/repositories/tradingState.js");
    const { todayEtDateString } = await import("../trading/marketClock.js");

    const duringEntryWindow = new Date(Date.UTC(2026, 0, 14, 15, 0, 0)); // 10:00 AM ET
    const todayEt = todayEtDateString(duringEntryWindow);
    incrementTradesToday(todayEt);
    incrementTradesToday(todayEt);
    incrementTradesToday(todayEt);

    expect(await runTradingScan(duringEntryWindow)).toEqual({ status: "skipped", summary: "max 3 trades/day reached" });
  });

  it("is skipped past the flat time when no position is open (no exit to manage)", async () => {
    const { runTradingScan } = await import("./tradingScanJob.js");
    const afterFlatTime = new Date(Date.UTC(2026, 0, 14, 20, 45, 0)); // 3:45 PM ET
    expect(await runTradingScan(afterFlatTime)).toEqual({ status: "skipped", summary: "past flat time, no position open" });
  });
});
