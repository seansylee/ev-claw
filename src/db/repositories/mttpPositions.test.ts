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

const SETUP_ID = "2026-12-16|SPY|1|09:35:00";

describe("mttpPositions repository", () => {
  beforeEach(async () => {
    const { getDb } = await import("../client.js");
    const db = getDb();
    db.exec("DELETE FROM mttp_positions");
    db.exec("DELETE FROM mttp_setups");
    db.exec(
      `INSERT INTO mttp_setups (setup_id, session_date, symbol, direction, state, state_started_at, created_at, updated_at)
       VALUES ('${SETUP_ID}', '2026-12-16', 'SPY', 1, 'ENTRY_PENDING', ${Date.now()}, ${Date.now()}, ${Date.now()})`
    );
  });

  it("creates a PENDING position with no fill yet", async () => {
    const { createPendingPosition, getPosition } = await import("./mttpPositions.js");
    const id = createPendingPosition({
      setupId: SETUP_ID,
      symbol: "SPY",
      direction: 1,
      contractId: "SPY260117C00600000",
      optionType: "CALL",
      strike: 600,
      expiration: "2026-12-17",
      delta: 0.7,
      entryLimitPrice: 3.0,
      technicalStop: 598.27,
      signalAtr: 0.18,
    });

    const row = getPosition(id);
    expect(row?.entry_order_state).toBe("PENDING");
    expect(row?.exit_state).toBe("NONE");
    expect(row?.entry_fill_price).toBeNull();
  });

  it("recordEntryFill transitions to FILLED with the actual fill price/quantity", async () => {
    const { createPendingPosition, getPosition, recordEntryFill } = await import("./mttpPositions.js");
    const id = createPendingPosition({
      setupId: SETUP_ID,
      symbol: "SPY",
      direction: 1,
      contractId: "SPY260117C00600000",
      optionType: "CALL",
      strike: 600,
      expiration: "2026-12-17",
      entryLimitPrice: 3.0,
      technicalStop: 598.27,
      signalAtr: 0.18,
    });

    recordEntryFill(id, 3.0, 1, Date.now());
    const row = getPosition(id);
    expect(row?.entry_order_state).toBe("FILLED");
    expect(row?.entry_fill_price).toBe(3.0);
    expect(row?.entry_fill_quantity).toBe(1);
  });

  it("cancelEntry marks the order CANCELED without touching exit_state", async () => {
    const { createPendingPosition, getPosition, cancelEntry } = await import("./mttpPositions.js");
    const id = createPendingPosition({
      setupId: SETUP_ID,
      symbol: "SPY",
      direction: 1,
      contractId: "SPY260117C00600000",
      optionType: "CALL",
      strike: 600,
      expiration: "2026-12-17",
      entryLimitPrice: 3.0,
      technicalStop: 598.27,
      signalAtr: 0.18,
    });

    cancelEntry(id);
    const row = getPosition(id);
    expect(row?.entry_order_state).toBe("CANCELED");
    expect(row?.exit_state).toBe("NONE");
  });

  it("latchExit then closePosition records the final reason, fill, and realized P/L", async () => {
    const { createPendingPosition, getPosition, recordEntryFill, latchExit, closePosition } = await import("./mttpPositions.js");
    const id = createPendingPosition({
      setupId: SETUP_ID,
      symbol: "SPY",
      direction: 1,
      contractId: "SPY260117C00600000",
      optionType: "CALL",
      strike: 600,
      expiration: "2026-12-17",
      entryLimitPrice: 3.0,
      technicalStop: 598.27,
      signalAtr: 0.18,
    });
    recordEntryFill(id, 3.0, 1, Date.now());

    latchExit(id, "TAKE_PROFIT");
    expect(getPosition(id)?.exit_state).toBe("EXIT_PENDING");

    closePosition(id, 3.23, Date.now(), 23);
    const row = getPosition(id);
    expect(row?.exit_state).toBe("CLOSED");
    expect(row?.exit_reason).toBe("TAKE_PROFIT");
    expect(row?.exit_fill_price).toBe(3.23);
    expect(row?.realized_pnl).toBe(23);
  });

  it("getOpenPosition ignores a CLOSED position for the same setup", async () => {
    const { createPendingPosition, recordEntryFill, closePosition, getOpenPosition } = await import("./mttpPositions.js");
    const id = createPendingPosition({
      setupId: SETUP_ID,
      symbol: "SPY",
      direction: 1,
      contractId: "SPY260117C00600000",
      optionType: "CALL",
      strike: 600,
      expiration: "2026-12-17",
      entryLimitPrice: 3.0,
      technicalStop: 598.27,
      signalAtr: 0.18,
    });
    recordEntryFill(id, 3.0, 1, Date.now());
    closePosition(id, 3.23, Date.now(), 23);

    expect(getOpenPosition(SETUP_ID)).toBeUndefined();
  });
});
