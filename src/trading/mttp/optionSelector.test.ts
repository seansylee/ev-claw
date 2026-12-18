import { describe, expect, it } from "vitest";
import { isEligibleContract, selectContract } from "./optionSelector.js";
import type { OptionContract } from "./types.js";

const NOW = new Date("2026-12-16T20:00:00Z");

function contract(overrides: Partial<OptionContract> = {}): OptionContract {
  return {
    contractId: "c1",
    symbol: "SPY",
    type: "CALL",
    strike: 595,
    expiration: "2026-12-17",
    delta: 0.7,
    bid: 2.95,
    ask: 3.0,
    askSize: 10,
    multiplier: 100,
    quoteTimestamp: "2026-12-16T19:59:58Z", // 2s old
    ...overrides,
  };
}

const CALL_INPUT = { type: "CALL" as const, underlyingMid: 600, now: NOW };
const PUT_INPUT = { type: "PUT" as const, underlyingMid: 600, now: NOW };

describe("isEligibleContract — call vs put strike/delta side", () => {
  it("accepts a call strictly ITM (strike < mid) with delta in [0.65,0.80]", () => {
    expect(isEligibleContract(contract(), CALL_INPUT)).toBe(true);
  });

  it("rejects a call at exactly-the-money (strike == mid) — strict ITM required", () => {
    expect(isEligibleContract(contract({ strike: 600 }), CALL_INPUT)).toBe(false);
  });

  it("rejects a call struck above the underlying (OTM)", () => {
    expect(isEligibleContract(contract({ strike: 605 }), CALL_INPUT)).toBe(false);
  });

  it("accepts a put strictly ITM (strike > mid) with delta in [-0.80,-0.65]", () => {
    expect(isEligibleContract(contract({ type: "PUT", strike: 605, delta: -0.7 }), PUT_INPUT)).toBe(true);
  });

  it("rejects a put with a positive delta (wrong sign for a put)", () => {
    expect(isEligibleContract(contract({ type: "PUT", strike: 605, delta: 0.7 }), PUT_INPUT)).toBe(false);
  });
});

describe("isEligibleContract — delta range endpoints (inclusive)", () => {
  it("accepts delta exactly at 0.65 and exactly at 0.80", () => {
    expect(isEligibleContract(contract({ delta: 0.65 }), CALL_INPUT)).toBe(true);
    expect(isEligibleContract(contract({ delta: 0.8 }), CALL_INPUT)).toBe(true);
  });

  it("rejects delta just outside [0.65,0.80]", () => {
    expect(isEligibleContract(contract({ delta: 0.64 }), CALL_INPUT)).toBe(false);
    expect(isEligibleContract(contract({ delta: 0.81 }), CALL_INPUT)).toBe(false);
  });
});

describe("isEligibleContract — liquidity, staleness, spread", () => {
  it("rejects a non-positive bid", () => {
    expect(isEligibleContract(contract({ bid: 0 }), CALL_INPUT)).toBe(false);
  });

  it("rejects a crossed quote (ask < bid)", () => {
    expect(isEligibleContract(contract({ bid: 3.1, ask: 3.0 }), CALL_INPUT)).toBe(false);
  });

  it("rejects an ask size below 1 (effectively no displayed liquidity)", () => {
    expect(isEligibleContract(contract({ askSize: 0 }), CALL_INPUT)).toBe(false);
  });

  it("rejects a quote older than 5 seconds", () => {
    const stale = contract({ quoteTimestamp: "2026-12-16T19:59:54Z" }); // 6s old
    expect(isEligibleContract(stale, CALL_INPUT)).toBe(false);
  });

  it("accepts a quote exactly at the 5-second boundary", () => {
    const edge = contract({ quoteTimestamp: "2026-12-16T19:59:55Z" }); // exactly 5s old
    expect(isEligibleContract(edge, CALL_INPUT)).toBe(true);
  });

  it("rejects a quote with a future timestamp", () => {
    const future = contract({ quoteTimestamp: "2026-12-16T20:00:01Z" });
    expect(isEligibleContract(future, CALL_INPUT)).toBe(false);
  });

  it("accepts a relative spread exactly at 0.02", () => {
    // mid=(3.00+2.94)/2=2.97, spread=0.06/2.97=0.0202... need exact 0.02: pick bid/ask so (ask-bid)/mid=0.02.
    // mid=m, ask-bid=0.02*m. Choose bid=2.97,ask=3.03 -> mid=3.0, spread=0.06/3.0=0.02 exactly.
    const exact = contract({ bid: 2.97, ask: 3.03 });
    expect(isEligibleContract(exact, CALL_INPUT)).toBe(true);
  });

  it("rejects a relative spread just above 0.02", () => {
    const wide = contract({ bid: 2.9, ask: 3.1 }); // mid=3.0, spread=0.2/3.0=0.0667
    expect(isEligibleContract(wide, CALL_INPUT)).toBe(false);
  });
});

describe("selectContract — deterministic ranking", () => {
  it("prefers the tighter relative spread first", () => {
    const tight = contract({ contractId: "tight", bid: 2.99, ask: 3.01 }); // spread ~0.0067
    const wider = contract({ contractId: "wider", bid: 2.97, ask: 3.03 }); // spread 0.02 — still eligible, just wider
    expect(selectContract([wider, tight], CALL_INPUT)?.contractId).toBe("tight");
  });

  it("breaks a spread tie by delta closest to 0.70", () => {
    const close = contract({ contractId: "close-delta", delta: 0.7 });
    const far = contract({ contractId: "far-delta", delta: 0.78 });
    expect(selectContract([far, close], CALL_INPUT)?.contractId).toBe("close-delta");
  });

  it("breaks a spread+delta tie by larger ask size", () => {
    const bigger = contract({ contractId: "bigger", askSize: 50 });
    const smaller = contract({ contractId: "smaller", askSize: 5 });
    expect(selectContract([smaller, bigger], CALL_INPUT)?.contractId).toBe("bigger");
  });

  it("breaks a full tie by ascending canonical contract ID", () => {
    const b = contract({ contractId: "zzz" });
    const a = contract({ contractId: "aaa" });
    expect(selectContract([b, a], CALL_INPUT)?.contractId).toBe("aaa");
  });

  it("returns undefined when nothing is eligible — no fallback to a wider spread or different delta range", () => {
    const tooFarOtm = contract({ strike: 650 });
    expect(selectContract([tooFarOtm], CALL_INPUT)).toBeUndefined();
  });
});
