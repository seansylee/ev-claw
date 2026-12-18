import { describe, expect, it } from "vitest";
import { selectWinningCandidate, type ArbitrationCandidate } from "./portfolioArbiter.js";
import type { EntryCandidate, OptionContract } from "./types.js";

function contract(overrides: Partial<OptionContract> = {}): OptionContract {
  return {
    contractId: "c1",
    symbol: "SPY",
    type: "CALL",
    strike: 595,
    expiration: "2026-01-21",
    delta: 0.7,
    bid: 2.95,
    ask: 3.0,
    askSize: 10,
    multiplier: 100,
    quoteTimestamp: "2026-01-20T15:22:00Z",
    ...overrides,
  };
}

function candidateFor(symbol: "SPY" | "QQQ", contractOverrides: Partial<OptionContract> = {}): ArbitrationCandidate {
  const c = contract({ symbol, ...contractOverrides });
  const entry: EntryCandidate = {
    triggerId: "T1_COMBINED",
    setupId: `setup-${symbol}`,
    symbol,
    direction: 1,
    signalTimestamp: "2026-01-20T15:22:00Z",
    signalClose: 601.5,
    signalAtr: 0.2,
    entryBoundary: 601.42,
    pullbackHigh: 601.42,
    pullbackLow: 601.05,
    technicalStop: 601.03,
  };
  return { symbol, contract: c, candidate: entry };
}

describe("selectWinningCandidate", () => {
  it("picks the tighter relative spread across symbols", () => {
    const spy = candidateFor("SPY", { bid: 2.9, ask: 3.1 }); // wider spread
    const qqq = candidateFor("QQQ", { bid: 2.99, ask: 3.01 }); // tighter spread
    expect(selectWinningCandidate([spy, qqq])?.symbol).toBe("QQQ");
  });

  it("breaks a spread tie by SPY before QQQ", () => {
    const spy = candidateFor("SPY");
    const qqq = candidateFor("QQQ");
    expect(selectWinningCandidate([qqq, spy])?.symbol).toBe("SPY");
  });

  it("breaks a full tie by ascending canonical contract ID", () => {
    const a = candidateFor("SPY", { contractId: "aaa" });
    const b = candidateFor("SPY", { contractId: "zzz" });
    expect(selectWinningCandidate([b, a])?.contract.contractId).toBe("aaa");
  });

  it("returns undefined for an empty batch", () => {
    expect(selectWinningCandidate([])).toBeUndefined();
  });
});
