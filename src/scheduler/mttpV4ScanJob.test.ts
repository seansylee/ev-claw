import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bar } from "../trading/types.js";
import type { ExecutionAdapter } from "../trading/mttp/executionAdapter.js";
import type { EntryCandidate, OptionContract } from "../trading/mttp/types.js";

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-test-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

// Same fixture shape as trendGates.test.ts: a clean, non-volatile bullish
// series verified (separately, via script) to pass all 18 trend gates AND
// all 7 global gates simultaneously at 2026-01-20T15:15:00Z (10:15 ET).
// Open != close deliberately (realistic continuous price action) since
// T1_COMBINED's body-direction gate depends on it.
function barOC(minutesFromStart: number, open: number, close: number, high: number, low: number, volume = 1000): Bar {
  const totalMinutes = 14 * 60 + minutesFromStart;
  const hh = String(((Math.floor(totalMinutes / 60) % 24) + 24) % 24).padStart(2, "0");
  const mm = String(((totalMinutes % 60) + 60) % 60).padStart(2, "0");
  return { time: `2026-01-20T${hh}:${mm}:00Z`, open, high, low, close, volume };
}
function bar(minutesFromStart: number, close: number, high: number, low: number, volume = 1000): Bar {
  return barOC(minutesFromStart, close, close, high, low, volume);
}
function uptrend(n: number, stepMinutes: number, startPrice: number, stepSize: number): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const base = startPrice + i * stepSize;
    bars.push(bar(i * stepMinutes, base + stepSize / 2, base + stepSize, base, 1000));
  }
  return bars;
}
function sawtoothUp(n: number, upStep: number, downStep: number, downEvery: number): Bar[] {
  const bars: Bar[] = [];
  let price = 600;
  for (let i = 0; i < n; i++) {
    const isDown = (i + 1) % downEvery === 0;
    const close = isDown ? price - downStep : price + upStep;
    const open = price;
    const high = Math.max(open, close) + 0.05;
    const low = Math.min(open, close) - 0.05;
    bars.push(barOC(i * 5, open, close, high, low, 1000));
    price = close;
  }
  return bars;
}
function build1mFromCloses(bars5m: Bar[]): Bar[] {
  const out: Bar[] = [];
  const closes = [bars5m[0].open, ...bars5m.map((b) => b.close)];
  for (let i = 0; i < bars5m.length; i++) {
    const from = closes[i];
    const to = closes[i + 1];
    for (let sub = 1; sub <= 5; sub++) {
      const prevFrac = (sub - 1) / 5;
      const frac = sub / 5;
      const open = from + (to - from) * prevFrac;
      const close = from + (to - from) * frac;
      const high = Math.max(open, close) + 0.02;
      const low = Math.min(open, close) - 0.02;
      out.push(barOC(i * 5 - 5 + sub, open, close, high, low, bars5m[i].volume / 5));
    }
  }
  return out;
}

const BULLISH_30M = uptrend(40, 30, 600, 0.3);
const BULLISH_15M = uptrend(60, 15, 600, 0.2);
const BULLISH_5M = sawtoothUp(50, 0.2, 0.15, 2);
const BULLISH_1M = build1mFromCloses(BULLISH_5M);
const NOW = new Date("2026-01-20T15:15:00Z"); // 10:15 ET
const SESSION_DATE = "2026-01-20";

function fakeAdapter(overrides: Partial<ExecutionAdapter> = {}): ExecutionAdapter {
  return {
    clock: { now: () => NOW },
    quotes: {
      async getOptionQuote() {
        return undefined;
      },
      async getUnderlyingMid() {
        return 601.25;
      },
    },
    async fetchContracts() {
      return [];
    },
    ...overrides,
  };
}

function eligibleContract(overrides: Partial<OptionContract> = {}): OptionContract {
  return {
    contractId: "SPY-CALL-1",
    symbol: "SPY",
    type: "CALL",
    strike: 595,
    expiration: "2026-01-21",
    delta: 0.7,
    bid: 2.95,
    ask: 3.0,
    askSize: 10,
    multiplier: 100,
    quoteTimestamp: NOW.toISOString(),
    ...overrides,
  };
}

describe("processSymbolDirectionTick — SCANNING arms to TREND_CONFIRMED", () => {
  beforeEach(async () => {
    const { getDb } = await import("../db/client.js");
    const db = getDb();
    for (const t of ["mttp_positions", "mttp_setups", "mttp_risk_ledger", "mttp_journal"]) db.exec(`DELETE FROM ${t}`);
  });

  it("arms on the first tick when trend/global gates all pass and the portfolio is clear", async () => {
    const { processSymbolDirectionTick } = await import("./mttpV4ScanJob.js");
    const { getCurrentSetup } = await import("../db/repositories/mttpSetups.js");

    await processSymbolDirectionTick(
      {
        symbol: "SPY",
        direction: 1,
        now: NOW,
        sessionDate: SESSION_DATE,
        regularCloseEt: "16:00",
        bars30m: BULLISH_30M,
        bars15m: BULLISH_15M,
        bars5m: BULLISH_5M,
        bars1m: BULLISH_1M,
        rvol5m: 1.5,
        rvol1m: 1.8,
        underlyingMid: 601.25,
        E0: 100000,
      },
      fakeAdapter()
    );

    const row = getCurrentSetup("SPY", 1, SESSION_DATE);
    expect(row?.state).toBe("TREND_CONFIRMED");
  });
});

describe("submitEntry — contract selection, sizing, and position creation", () => {
  beforeEach(async () => {
    const { getDb } = await import("../db/client.js");
    const db = getDb();
    for (const t of ["mttp_positions", "mttp_setups", "mttp_risk_ledger", "mttp_journal"]) db.exec(`DELETE FROM ${t}`);
  });

  it("selects the eligible contract, sizes it, creates a pending position, and moves the setup to ENTRY_PENDING", async () => {
    const { submitEntry } = await import("./mttpV4ScanJob.js");
    const { createScanningSetup, updateSetup, getCurrentSetup } = await import("../db/repositories/mttpSetups.js");
    const { getOpenPosition } = await import("../db/repositories/mttpPositions.js");
    const { freezeStartingEquityIfAbsent } = await import("../db/repositories/mttpRiskLedger.js");

    freezeStartingEquityIfAbsent(SESSION_DATE, 100000); // submitEntry (called directly, bypassing processSymbolDirectionTick) expects E0 already frozen
    const created = createScanningSetup("SPY", 1, SESSION_DATE);
    const setupId = `${SESSION_DATE}|SPY|1|2026-01-20T15:10:00Z`;
    updateSetup(created.id, { setup_id: setupId, state: "AWAITING_CONFIRMATION", pullback_high: 601.42, pullback_low: 601.05 });
    const row = getCurrentSetup("SPY", 1, SESSION_DATE)!;

    const candidate: EntryCandidate = {
      triggerId: "T1_COMBINED",
      setupId,
      symbol: "SPY",
      direction: 1,
      signalTimestamp: NOW.toISOString(),
      signalClose: 601.5,
      signalAtr: 0.2,
      entryBoundary: 601.42,
      pullbackHigh: 601.42,
      pullbackLow: 601.05,
      technicalStop: 601.03,
    };

    const adapter = fakeAdapter({
      async fetchContracts() {
        return [eligibleContract(), eligibleContract({ contractId: "SPY-CALL-OTM", strike: 650, delta: 0.3 })];
      },
    });

    await submitEntry(
      row,
      candidate,
      {
        symbol: "SPY",
        direction: 1,
        now: NOW,
        sessionDate: SESSION_DATE,
        regularCloseEt: "16:00",
        bars30m: [],
        bars15m: [],
        bars5m: [],
        bars1m: [],
        rvol5m: undefined,
        rvol1m: undefined,
        underlyingMid: 601.25,
        E0: 100000,
      },
      adapter
    );

    const updatedRow = getCurrentSetup("SPY", 1, SESSION_DATE)!;
    expect(updatedRow.state).toBe("ENTRY_PENDING");

    const position = getOpenPosition(setupId);
    expect(position?.contract_id).toBe("SPY-CALL-1"); // the strictly-ITM, in-delta-range contract, not the far OTM one
    expect(position?.entry_order_state).toBe("PENDING");
    expect(position?.entry_limit_price).toBe(3.0);
  });

  it("invalidates the setup when no contract is eligible", async () => {
    const { submitEntry } = await import("./mttpV4ScanJob.js");
    const { createScanningSetup, updateSetup, getCurrentSetup } = await import("../db/repositories/mttpSetups.js");
    const { freezeStartingEquityIfAbsent } = await import("../db/repositories/mttpRiskLedger.js");

    freezeStartingEquityIfAbsent(SESSION_DATE, 100000);
    const created = createScanningSetup("SPY", 1, SESSION_DATE);
    const setupId = `${SESSION_DATE}|SPY|1|2026-01-20T15:10:00Z`;
    updateSetup(created.id, { setup_id: setupId, state: "AWAITING_CONFIRMATION", pullback_high: 601.42, pullback_low: 601.05 });
    const row = getCurrentSetup("SPY", 1, SESSION_DATE)!;

    const candidate: EntryCandidate = {
      triggerId: "T1_COMBINED",
      setupId,
      symbol: "SPY",
      direction: 1,
      signalTimestamp: NOW.toISOString(),
      signalClose: 601.5,
      signalAtr: 0.2,
      entryBoundary: 601.42,
      pullbackHigh: 601.42,
      pullbackLow: 601.05,
      technicalStop: 601.03,
    };

    await submitEntry(
      row,
      candidate,
      {
        symbol: "SPY",
        direction: 1,
        now: NOW,
        sessionDate: SESSION_DATE,
        regularCloseEt: "16:00",
        bars30m: [],
        bars15m: [],
        bars5m: [],
        bars1m: [],
        rvol5m: undefined,
        rvol1m: undefined,
        underlyingMid: 601.25,
        E0: 100000,
      },
      fakeAdapter() // fetchContracts returns [] by default
    );

    const updatedRow = getCurrentSetup("SPY", 1, SESSION_DATE)!;
    expect(updatedRow.state).toBe("INVALIDATED");
  });
});

describe("processSymbolDirectionTick — order lifecycle (ENTRY_PENDING -> POSITION_OPEN -> CLOSED)", () => {
  const SETUP_ID = `${SESSION_DATE}|SPY|1|2026-01-20T15:10:00Z`;

  beforeEach(async () => {
    const { getDb } = await import("../db/client.js");
    const db = getDb();
    for (const t of ["mttp_positions", "mttp_setups", "mttp_risk_ledger", "mttp_journal"]) db.exec(`DELETE FROM ${t}`);

    const { createScanningSetup, updateSetup } = await import("../db/repositories/mttpSetups.js");
    const created = createScanningSetup("SPY", 1, SESSION_DATE);
    updateSetup(created.id, {
      setup_id: SETUP_ID,
      state: "ENTRY_PENDING",
      pullback_high: 601.42,
      pullback_low: 601.05,
      entry_boundary: 601.42,
      technical_stop: 601.03,
      signal_atr: 0.2,
    });

    const { createPendingPosition } = await import("../db/repositories/mttpPositions.js");
    createPendingPosition({
      setupId: SETUP_ID,
      symbol: "SPY",
      direction: 1,
      contractId: "SPY-CALL-1",
      optionType: "CALL",
      strike: 595,
      expiration: "2026-01-21",
      delta: 0.7,
      entryLimitPrice: 3.0,
      technicalStop: 601.03,
      signalAtr: 0.2,
    });
  });

  function tickInputs() {
    return {
      symbol: "SPY" as const,
      direction: 1 as const,
      now: NOW,
      sessionDate: SESSION_DATE,
      regularCloseEt: "16:00",
      bars30m: BULLISH_30M,
      bars15m: BULLISH_15M,
      bars5m: BULLISH_5M,
      bars1m: BULLISH_1M,
      rvol5m: 1.5,
      rvol1m: 1.8,
      underlyingMid: 601.5,
      E0: 100000,
    };
  }

  it("fills the pending entry when the observed ask is at/below the limit with sufficient size", async () => {
    const { processSymbolDirectionTick } = await import("./mttpV4ScanJob.js");
    const { getCurrentSetup } = await import("../db/repositories/mttpSetups.js");
    const { getOpenPosition } = await import("../db/repositories/mttpPositions.js");

    await processSymbolDirectionTick(
      tickInputs(),
      fakeAdapter({
        quotes: {
          async getOptionQuote() {
            return { bid: 2.95, ask: 3.0, askSize: 5, delta: 0.7, quoteTimestamp: NOW.toISOString() };
          },
          async getUnderlyingMid() {
            return 601.5;
          },
        },
      })
    );

    const row = getCurrentSetup("SPY", 1, SESSION_DATE)!;
    expect(row.state).toBe("POSITION_OPEN");
    const position = getOpenPosition(SETUP_ID)!;
    expect(position.entry_order_state).toBe("FILLED");
    expect(position.entry_fill_price).toBe(3.0);
  });

  it("then closes the position on a TAKE_PROFIT exit and records realized P/L", async () => {
    const { processSymbolDirectionTick } = await import("./mttpV4ScanJob.js");
    const { getCurrentSetup, updateSetup } = await import("../db/repositories/mttpSetups.js");
    const { getOpenPosition, recordEntryFill } = await import("../db/repositories/mttpPositions.js");

    // Simulate the entry already having filled (step 1 above, done directly here to isolate this test).
    const openRow = getCurrentSetup("SPY", 1, SESSION_DATE)!;
    const position = getOpenPosition(SETUP_ID)!;
    recordEntryFill(position.id, 3.0, 1, NOW.getTime() - 60_000);
    updateSetup(openRow.id, { state: "POSITION_OPEN" });

    await processSymbolDirectionTick(
      tickInputs(),
      fakeAdapter({
        quotes: {
          async getOptionQuote() {
            return { bid: 3.3, ask: 3.35, askSize: 5, delta: 0.75, quoteTimestamp: NOW.toISOString() }; // bid >= 1.075*3.00
          },
          async getUnderlyingMid() {
            return 601.5;
          },
        },
      })
    );

    const row = getCurrentSetup("SPY", 1, SESSION_DATE)!;
    expect(row.state).toBe("CLOSED");
    const closedPosition = getOpenPosition(SETUP_ID);
    expect(closedPosition).toBeUndefined(); // getOpenPosition excludes CLOSED

    const { getLedger } = await import("../db/repositories/mttpRiskLedger.js");
    const ledger = getLedger(SESSION_DATE)!;
    expect(ledger.realized_net).toBeCloseTo((3.3 - 3.0) * 100, 6);
  });
});
