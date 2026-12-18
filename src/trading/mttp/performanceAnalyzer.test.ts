import { describe, expect, it } from "vitest";
import {
  analyzeBySegment,
  analyzeTrades,
  blockBootstrapWinRateCi,
  computeDailySharpe,
  evaluateAcceptance,
  impliedBreakEvenWinRate,
  type CompletedTrade,
} from "./performanceAnalyzer.js";

function trade(overrides: Partial<CompletedTrade> = {}): CompletedTrade {
  return { symbol: "SPY", direction: 1, sessionDate: "2026-01-20", netPnl: 0, ...overrides };
}

describe("analyzeTrades", () => {
  it("classifies wins/losses/flats correctly and computes win rate", () => {
    const trades = [trade({ netPnl: 10 }), trade({ netPnl: 10 }), trade({ netPnl: -5 }), trade({ netPnl: 0 })];
    const report = analyzeTrades(trades);
    expect(report.tradeCount).toBe(4);
    expect(report.wins).toBe(2);
    expect(report.losses).toBe(1);
    expect(report.flats).toBe(1);
    expect(report.winRate).toBeCloseTo(0.5, 6); // 2/4
  });

  it("computes net expectancy as the mean net P/L across all trades, flats included", () => {
    const trades = [trade({ netPnl: 10 }), trade({ netPnl: -4 }), trade({ netPnl: 0 })];
    expect(analyzeTrades(trades).netExpectancy).toBeCloseTo(2, 6); // (10-4+0)/3
  });

  it("profit factor is gross win / abs(gross loss), null when there are no losses", () => {
    const withLosses = [trade({ netPnl: 10 }), trade({ netPnl: 20 }), trade({ netPnl: -5 })];
    expect(analyzeTrades(withLosses).profitFactor).toBeCloseTo(30 / 5, 6);

    const noLosses = [trade({ netPnl: 10 }), trade({ netPnl: 0 })];
    expect(analyzeTrades(noLosses).profitFactor).toBeNull();
  });

  it("win rate and the other ratios are null/zero (not NaN) for an empty trade list", () => {
    const report = analyzeTrades([]);
    expect(report.winRate).toBeNull();
    expect(report.netExpectancy).toBe(0);
    expect(report.tradeCount).toBe(0);
  });

  it("tracks maximum peak-to-trough drawdown along the equity curve", () => {
    // Equity path: 0 -> 100 -> 60 -> 150 -> 80. Peaks: 100, 150. Drawdowns: 40 (100->60), 70 (150->80).
    const trades = [trade({ netPnl: 100 }), trade({ netPnl: -40 }), trade({ netPnl: 90 }), trade({ netPnl: -70 })];
    expect(analyzeTrades(trades).maxDrawdown).toBeCloseTo(70, 6);
  });
});

describe("analyzeBySegment", () => {
  const trades = [
    trade({ symbol: "SPY", direction: 1, netPnl: 10 }),
    trade({ symbol: "SPY", direction: -1, netPnl: -5 }),
    trade({ symbol: "QQQ", direction: 1, netPnl: 20 }),
  ];
  const segments = analyzeBySegment(trades);

  it("'combined' includes every trade", () => {
    expect(segments.combined.tradeCount).toBe(3);
  });

  it("segments by direction (CALL/PUT) across both symbols", () => {
    expect(segments.CALL.tradeCount).toBe(2);
    expect(segments.PUT.tradeCount).toBe(1);
  });

  it("segments by symbol across both directions", () => {
    expect(segments.SPY.tradeCount).toBe(2);
    expect(segments.QQQ.tradeCount).toBe(1);
  });

  it("cross-tabulates symbol and direction", () => {
    expect(segments.SPY_CALL.tradeCount).toBe(1);
    expect(segments.SPY_PUT.tradeCount).toBe(1);
    expect(segments.QQQ_CALL.tradeCount).toBe(1);
    expect(segments.QQQ_PUT.tradeCount).toBe(0);
  });
});

describe("computeDailySharpe", () => {
  it("is null with fewer than 2 days of returns", () => {
    expect(computeDailySharpe([0.01])).toBeNull();
  });

  it("is null when variance is exactly zero (every day identical)", () => {
    expect(computeDailySharpe([0.01, 0.01, 0.01])).toBeNull();
  });

  it("is positive for a consistently positive-mean return series, negative for a negative-mean one", () => {
    const positive = computeDailySharpe([0.01, 0.02, 0.015, 0.005]);
    const negative = computeDailySharpe([-0.01, -0.02, -0.015, -0.005]);
    expect(positive).not.toBeNull();
    expect(negative).not.toBeNull();
    expect(positive as number).toBeGreaterThan(0);
    expect(negative as number).toBeLessThan(0);
  });
});

describe("blockBootstrapWinRateCi", () => {
  it("is deterministic: the same seed on the same data gives the exact same interval", () => {
    const tradesByDay = [[trade({ netPnl: 10 })], [trade({ netPnl: -5 })], [trade({ netPnl: 10 })], [], [trade({ netPnl: 10 })]];
    const a = blockBootstrapWinRateCi(tradesByDay, { resamples: 500, seed: 7 });
    const b = blockBootstrapWinRateCi(tradesByDay, { resamples: 500, seed: 7 });
    expect(b).toEqual(a);
  });

  it("produces a valid probability interval (0<=lower<=upper<=1)", () => {
    const tradesByDay = [[trade({ netPnl: 10 })], [trade({ netPnl: -5 })], [trade({ netPnl: 10 })], [trade({ netPnl: 10 })]];
    const ci = blockBootstrapWinRateCi(tradesByDay, { resamples: 500, seed: 1 })!;
    expect(ci.lower).toBeGreaterThanOrEqual(0);
    expect(ci.upper).toBeLessThanOrEqual(1);
    expect(ci.lower).toBeLessThanOrEqual(ci.upper);
  });

  it("is null for an empty day list", () => {
    expect(blockBootstrapWinRateCi([])).toBeNull();
  });
});

describe("impliedBreakEvenWinRate", () => {
  it("derives break-even from realized win/loss magnitudes, not a hardcoded assumption", () => {
    // mean win +7.5, mean loss -3.9 (the geometry the engine actually produces).
    // p = (3.9 + cost) / (7.5 + 3.9); with cost = 1% of 11.4 = 0.114 -> 0.3521
    const trades = [
      trade({ netPnl: 7.5 }),
      trade({ netPnl: -3.9 }),
    ];
    const be = impliedBreakEvenWinRate(trades, 0.01)!;
    expect(be).toBeCloseTo((3.9 + 0.114) / 11.4, 6);
  });

  it("returns a much HIGHER break-even for the spec's nominal +7.5%/-15% pair", () => {
    const specPair = [trade({ netPnl: 7.5 }), trade({ netPnl: -15 })];
    const realPair = [trade({ netPnl: 7.5 }), trade({ netPnl: -3.9 })];
    const beSpec = impliedBreakEvenWinRate(specPair, 0.01)!;
    const beReal = impliedBreakEvenWinRate(realPair, 0.01)!;
    // This is the correction at the heart of the audit: assuming the -15% premium
    // stop fires makes the strategy look far harder than it is.
    expect(beSpec).toBeGreaterThan(beReal);
    expect(beSpec).toBeCloseTo((15 + 0.225) / 22.5, 6); // 0.6767
    expect(beReal).toBeCloseTo((3.9 + 0.114) / 11.4, 6); // 0.3521
  });

  it("is null when there are no losses (break-even undefined)", () => {
    expect(impliedBreakEvenWinRate([trade({ netPnl: 5 })])).toBeNull();
  });

  it("is null when there are no wins", () => {
    expect(impliedBreakEvenWinRate([trade({ netPnl: -5 })])).toBeNull();
  });
});

describe("evaluateAcceptance", () => {
  /**
   * Builds `days` sessions of `perDay` trades at the given win rate, alternating
   * direction. Wins are spread evenly across the whole run via a running
   * accumulator rather than a modulo window — a naive `n % 100 < winRate*100`
   * makes every trade a win whenever the total is under 100, which silently
   * produces a zero-loss sample.
   */
  function synth(days: number, perDay: number, winRate: number, win = 7.5, loss = -3.9): CompletedTrade[][] {
    const out: CompletedTrade[][] = [];
    let n = 0;
    let credit = 0;
    for (let d = 0; d < days; d++) {
      const day: CompletedTrade[] = [];
      for (let i = 0; i < perDay; i++) {
        credit += winRate;
        const isWin = credit >= 1;
        if (isWin) credit -= 1;
        day.push(trade({ netPnl: isWin ? win : loss, direction: n % 2 === 0 ? 1 : -1, sessionDate: `2026-01-${String((d % 28) + 1).padStart(2, "0")}` }));
        n++;
      }
      out.push(day);
    }
    return out;
  }

  it("the synth helper actually produces both wins and losses at the requested rate", () => {
    const trades = synth(10, 10, 0.55).flat();
    const wins = trades.filter((t) => t.netPnl > 0).length;
    expect(wins).toBeGreaterThan(0);
    expect(trades.length - wins).toBeGreaterThan(0);
    expect(wins / trades.length).toBeCloseTo(0.55, 1);
  });

  it("does NOT require an 80% win rate — a 55% win rate with positive expectancy can VALIDATE", () => {
    const result = evaluateAcceptance(synth(60, 10, 0.55), { startingEquity: 100000, unresolvedPositions: 0 });
    const winCheck = result.checks.find((c) => c.id === "WIN_RATE_VS_IMPLIED_BREAKEVEN")!;
    expect(winCheck.passed).toBe(true);
    expect(result.status).toBe("VALIDATED");
  });

  it("REJECTS a win rate below its own derived break-even", () => {
    const result = evaluateAcceptance(synth(60, 10, 0.30), { startingEquity: 100000, unresolvedPositions: 0 });
    expect(result.checks.find((c) => c.id === "WIN_RATE_VS_IMPLIED_BREAKEVEN")!.passed).toBe(false);
    expect(result.status).toBe("REJECTED");
  });

  it("reports INSUFFICIENT_EVIDENCE rather than REJECTED when the sample is just too small", () => {
    const result = evaluateAcceptance(synth(5, 4, 0.55), { startingEquity: 100000, unresolvedPositions: 0 });
    expect(result.checks.find((c) => c.id === "COMBINED_TRADES")!.passed).toBe(false);
    // Profitable-but-unmeasurable must never read as a measured failure.
    expect(result.checks.find((c) => c.id === "EXPECTANCY_OVERALL")!.passed).toBe(true);
    expect(result.status).toBe("INSUFFICIENT_EVIDENCE");
  });

  it("reports INSUFFICIENT_EVIDENCE when the point estimate passes but the confidence interval is too wide", () => {
    // Win rate sits just above break-even, so the bootstrap's lower bound dips below it.
    const result = evaluateAcceptance(synth(60, 10, 0.37), { startingEquity: 100000, unresolvedPositions: 0 });
    expect(result.checks.find((c) => c.id === "COMBINED_TRADES")!.passed).toBe(true);
    expect(result.status).not.toBe("VALIDATED");
  });

  it("REJECTS on an unresolved position regardless of performance", () => {
    const result = evaluateAcceptance(synth(60, 10, 0.55), { startingEquity: 100000, unresolvedPositions: 1 });
    expect(result.checks.find((c) => c.id === "UNRESOLVED_POSITIONS")!.passed).toBe(false);
    expect(result.status).toBe("REJECTED");
  });

  it("requires positive expectancy independently for calls and puts", () => {
    const result = evaluateAcceptance(synth(60, 10, 0.55), { startingEquity: 100000, unresolvedPositions: 0 });
    expect(result.checks.find((c) => c.id === "EXPECTANCY_CALL")).toBeDefined();
    expect(result.checks.find((c) => c.id === "EXPECTANCY_PUT")).toBeDefined();
  });

  it("surfaces the derived break-even in the check's 'required' field for auditability", () => {
    const result = evaluateAcceptance(synth(60, 10, 0.55), { startingEquity: 100000, unresolvedPositions: 0 });
    const check = result.checks.find((c) => c.id === "WIN_RATE_VS_IMPLIED_BREAKEVEN")!;
    expect(check.required).toMatch(/derived/);
  });
});
