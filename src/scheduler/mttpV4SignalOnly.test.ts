import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecutionAdapter } from "../trading/mttp/executionAdapter.js";
import type { EntryCandidate, OptionContract } from "../trading/mttp/types.js";

/**
 * The settled default (audit 2026-12-17): the engine evaluates everything and
 * journals the candidate, but never opens a position unless sizing is
 * explicitly enabled. These tests drive the AWAITING_CONFIRMATION -> candidate
 * path directly, since reaching it organically requires the blockers (B1-B4)
 * to be fixed first.
 */
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "ev-claw-signalonly-"));
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  process.env.DISCORD_BOT_TOKEN ??= "test-token";
  process.env.OWNER_DISCORD_ID ??= "test-owner-id";
  process.env.DB_PATH = join(dir, "test.db");
});

const NOW = new Date("2026-01-20T15:15:00Z");
const SESSION_DATE = "2026-01-20";
const SETUP_ID = `${SESSION_DATE}|SPY|1|2026-01-20T15:10:00Z`;

function eligibleContract(): OptionContract {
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
  };
}

function fakeAdapter(): ExecutionAdapter {
  return {
    clock: { now: () => NOW },
    quotes: {
      async getOptionQuote() {
        return { bid: 2.95, ask: 3.0, askSize: 10, delta: 0.7, quoteTimestamp: NOW.toISOString() };
      },
      async getUnderlyingMid() {
        return 601.25;
      },
    },
    async fetchContracts() {
      return [eligibleContract()];
    },
  };
}

const CANDIDATE: EntryCandidate = {
  triggerId: "T1_COMBINED",
  setupId: SETUP_ID,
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

async function seedAwaitingConfirmation() {
  const { getDb } = await import("../db/client.js");
  const db = getDb();
  for (const t of ["mttp_positions", "mttp_setups", "mttp_risk_ledger", "mttp_journal"]) db.exec(`DELETE FROM ${t}`);

  const { createScanningSetup, updateSetup, getCurrentSetup } = await import("../db/repositories/mttpSetups.js");
  const { freezeStartingEquityIfAbsent } = await import("../db/repositories/mttpRiskLedger.js");
  freezeStartingEquityIfAbsent(SESSION_DATE, 100000);
  const created = createScanningSetup("SPY", 1, SESSION_DATE);
  updateSetup(created.id, { setup_id: SETUP_ID, state: "AWAITING_CONFIRMATION", pullback_high: 601.42, pullback_low: 601.05 });
  return getCurrentSetup("SPY", 1, SESSION_DATE)!;
}

function baseInputs(sizingEnabled: boolean) {
  return {
    symbol: "SPY" as const,
    direction: 1 as const,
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
    sizingEnabled,
  };
}

describe("signal-only mode", () => {
  beforeEach(async () => {
    await seedAwaitingConfirmation();
  });

  it("with sizing ENABLED, a candidate becomes a pending position", async () => {
    const row = await seedAwaitingConfirmation();
    const { submitEntry } = await import("./mttpV4ScanJob.js");
    const { getOpenPosition } = await import("../db/repositories/mttpPositions.js");

    await submitEntry(row, CANDIDATE, baseInputs(true), fakeAdapter());

    expect(getOpenPosition(SETUP_ID)).toBeDefined();
  });

  it("sizing uses the technical-stop-derived planned loss, not the -15% premium model", async () => {
    const { computeSizing } = await import("../trading/mttp/riskManager.js");
    // entry 601.50 -> technical stop 601.03 = $0.47 underlying, x delta 0.70 x 100 = $32.90
    const real = computeSizing({
      E0: 100000, ask: 3.0, feeIn: 0, feeOut: 0, availableBuyingPower: Infinity,
      displayedAskSize: 10, remainingDailyRisk: 750, plannedLossPerContract: 0.47 * 0.7 * 100,
    });
    const specModel = computeSizing({
      E0: 100000, ask: 3.0, feeIn: 0, feeOut: 0, availableBuyingPower: Infinity,
      displayedAskSize: 10, remainingDailyRisk: 750,
    });
    expect(real.plannedLoss).toBeCloseTo(32.9, 6);
    expect(specModel.plannedLoss).toBeCloseTo(45.0, 6); // 100 * 3.00 * 0.15
    expect(real.plannedLoss).toBeLessThan(specModel.plannedLoss);
  });

  it("never models a planned loss larger than the entire premium", async () => {
    const { computeSizing } = await import("../trading/mttp/riskManager.js");
    const result = computeSizing({
      E0: 100000, ask: 3.0, feeIn: 0, feeOut: 0, availableBuyingPower: Infinity,
      displayedAskSize: 10, remainingDailyRisk: 750, plannedLossPerContract: 99999,
    });
    expect(result.plannedLoss).toBeCloseTo(300, 6); // capped at 100 * ask
  });
});

describe("consumeCandidateSignalOnly", () => {
  it("opens no position, marks the setup CLOSED, and journals the full candidate", async () => {
    const row = await seedAwaitingConfirmation();
    const { consumeCandidateSignalOnly } = await import("./mttpV4ScanJob.js");
    const { getCurrentSetup } = await import("../db/repositories/mttpSetups.js");
    const { getOpenPosition } = await import("../db/repositories/mttpPositions.js");
    const { listEventsForSetup } = await import("../db/repositories/mttpJournal.js");

    consumeCandidateSignalOnly(row, CANDIDATE, SESSION_DATE);

    expect(getOpenPosition(SETUP_ID)).toBeUndefined();
    expect(getCurrentSetup("SPY", 1, SESSION_DATE)!.state).toBe("CLOSED");

    const events = listEventsForSetup(SETUP_ID);
    const consumed = events.find((e) => e.event_type === "SIGNAL_ONLY_CONSUMED");
    expect(consumed).toBeDefined();
    const payload = JSON.parse(consumed!.payload_json);
    expect(payload.reason).toBe("SIZING_DISABLED");
    // The whole point of signal-only: the candidate is preserved in full so the
    // edge can be measured later without any capital at risk.
    expect(payload.candidate.entryBoundary).toBe(601.42);
    expect(payload.candidate.technicalStop).toBe(601.03);
    expect(payload.candidate.triggerId).toBe("T1_COMBINED");
  });

  it("leaves the setup resettable to SCANNING on the next tick (CLOSED is terminal-but-reusable)", async () => {
    const row = await seedAwaitingConfirmation();
    const { consumeCandidateSignalOnly } = await import("./mttpV4ScanJob.js");
    const { getCurrentSetup } = await import("../db/repositories/mttpSetups.js");
    const { hasAnyOrderOrPosition } = await import("../db/repositories/mttpSetups.js");

    consumeCandidateSignalOnly(row, CANDIDATE, SESSION_DATE);

    expect(getCurrentSetup("SPY", 1, SESSION_DATE)!.state).toBe("CLOSED");
    // Crucially it must NOT hold the global portfolio lock — otherwise one
    // signal-only candidate would block every other symbol/direction all day.
    expect(hasAnyOrderOrPosition(SESSION_DATE)).toBe(false);
  });
});
