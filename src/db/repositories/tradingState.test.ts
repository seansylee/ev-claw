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

describe("tradingState repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    getDb().exec("DELETE FROM trading_state");
  });

  it("starts at 0 trades today with no open position", async () => {
    const { getTradesToday, getTradingState } = await import("./tradingState.js");
    expect(getTradesToday("2026-01-01")).toBe(0);
    expect(getTradingState().position_open).toBe(0);
  });

  it("increments trades today and persists it", async () => {
    const { incrementTradesToday, getTradesToday } = await import("./tradingState.js");
    incrementTradesToday("2026-01-01");
    incrementTradesToday("2026-01-01");
    expect(getTradesToday("2026-01-01")).toBe(2);
  });

  it("resets trades today when the ET date rolls over", async () => {
    const { incrementTradesToday, getTradesToday } = await import("./tradingState.js");
    incrementTradesToday("2026-01-01");
    incrementTradesToday("2026-01-01");
    expect(getTradesToday("2026-01-02")).toBe(0); // new day -> reset
  });

  it("opens and closes a position, round-tripping its fields", async () => {
    const { openPosition, closePosition, getTradingState } = await import("./tradingState.js");

    openPosition({ side: "buy", entryPrice: 450.25, stopPrice: 449.5, targetPrice: 451.0, entryTime: "2026-01-01T15:00:00Z", quantity: "0.5" });

    let state = getTradingState();
    expect(state.position_open).toBe(1);
    expect(state.position_entry_price).toBe(450.25);
    expect(state.position_stop_price).toBe(449.5);
    expect(state.position_target_price).toBe(451.0);
    expect(state.position_quantity).toBe("0.5");

    closePosition();
    state = getTradingState();
    expect(state.position_open).toBe(0);
    expect(state.position_entry_price).toBeNull();
  });
});
