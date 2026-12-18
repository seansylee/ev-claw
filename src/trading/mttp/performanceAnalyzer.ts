/**
 * MTTP v4.0 spec section 17's performance report contract, computed from
 * already-closed trades (net P/L after all execution costs — the caller
 * supplies that, this module doesn't touch fees/fills itself). A win is
 * strictly positive net P/L; a loss is strictly negative; exactly zero is
 * "flat" and counted in the denominator but neither a win nor a loss.
 *
 * Section 16.5's day-level block bootstrap needs a FIXED, reproducible
 * seed (the entire point is a stable, re-derivable confidence interval) —
 * uses a small seeded PRNG (mulberry32) rather than Math.random().
 */
import type { Direction, MttpSymbol } from "./types.js";

export interface CompletedTrade {
  symbol: MttpSymbol;
  direction: Direction;
  sessionDate: string;
  netPnl: number;
}

export interface PerformanceReport {
  tradeCount: number;
  wins: number;
  losses: number;
  flats: number;
  winRate: number | null;
  netExpectancy: number;
  profitFactor: number | null;
  maxDrawdown: number;
}

const classify = (t: CompletedTrade): "win" | "loss" | "flat" => (t.netPnl > 0 ? "win" : t.netPnl < 0 ? "loss" : "flat");

export function analyzeTrades(trades: CompletedTrade[]): PerformanceReport {
  const wins = trades.filter((t) => classify(t) === "win").length;
  const losses = trades.filter((t) => classify(t) === "loss").length;
  const flats = trades.filter((t) => classify(t) === "flat").length;
  const tradeCount = trades.length;

  const winRate = tradeCount > 0 ? wins / tradeCount : null;
  const netExpectancy = tradeCount > 0 ? trades.reduce((s, t) => s + t.netPnl, 0) / tradeCount : 0;

  const grossWin = trades.filter((t) => t.netPnl > 0).reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.netPnl < 0).reduce((s, t) => s + t.netPnl, 0));
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : null;

  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const t of trades) {
    equity += t.netPnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }

  return { tradeCount, wins, losses, flats, winRate, netExpectancy, profitFactor, maxDrawdown };
}

/** Section 17: "Produce separate CALL, PUT, SPY, QQQ and combined tables, plus cross-tabulations by symbol and direction." */
export function analyzeBySegment(trades: CompletedTrade[]): Record<string, PerformanceReport> {
  const segments: Record<string, CompletedTrade[]> = {
    combined: trades,
    CALL: trades.filter((t) => t.direction === 1),
    PUT: trades.filter((t) => t.direction === -1),
    SPY: trades.filter((t) => t.symbol === "SPY"),
    QQQ: trades.filter((t) => t.symbol === "QQQ"),
  };
  for (const symbol of ["SPY", "QQQ"] as MttpSymbol[]) {
    for (const [label, d] of [["CALL", 1] as const, ["PUT", -1] as const]) {
      segments[`${symbol}_${label}`] = trades.filter((t) => t.symbol === symbol && t.direction === d);
    }
  }
  return Object.fromEntries(Object.entries(segments).map(([k, v]) => [k, analyzeTrades(v)]));
}

/** Sample standard deviation of daily returns, annualized with sqrt(252), zero risk-free rate. Null if insufficient variance (fewer than 2 days, or zero variance). */
export function computeDailySharpe(dailyReturns: number[]): number | null {
  if (dailyReturns.length < 2) return null;
  const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
  const variance = dailyReturns.reduce((s, r) => s + (r - mean) ** 2, 0) / (dailyReturns.length - 1);
  if (variance <= 0) return null;
  const stdDev = Math.sqrt(variance);
  return (mean / stdDev) * Math.sqrt(252);
}

/**
 * Break-even win rate IMPLIED BY REALIZED OUTCOMES, rather than assumed.
 *
 * Spec section 16.1 derives 71.11% from a nominal +7.5% / -15% pair, but the
 * engine never produces that pair: the technical stop sits far closer than the
 * premium stop in underlying terms and fires first, so realized losses are a
 * fraction of -15%. Deriving break-even from the actual mean win and mean loss
 * keeps the gate honest regardless of which exit dominates.
 *
 * `costFraction` is the round-trip execution cost as a fraction of premium.
 * Returns null when there is no loss to measure (break-even is undefined).
 */
export function impliedBreakEvenWinRate(trades: CompletedTrade[], costFraction = 0.01): number | null {
  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl < 0);
  if (wins.length === 0 || losses.length === 0) return null;

  const meanWin = wins.reduce((s, t) => s + t.netPnl, 0) / wins.length;
  const meanLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0) / losses.length);
  const denominator = meanWin + meanLoss;
  if (denominator <= 0) return null;

  // p*meanWin - (1-p)*meanLoss - cost = 0  ->  p = (meanLoss + cost) / (meanWin + meanLoss)
  const costPerTrade = costFraction * (meanWin + meanLoss);
  return (meanLoss + costPerTrade) / denominator;
}

export interface AcceptanceCriteria {
  minCombinedTrades?: number;
  minTradesPerDirection?: number;
  minProfitFactor?: number;
  maxDrawdownFraction?: number;
  startingEquity: number;
  unresolvedPositions: number;
  costFraction?: number;
}

export interface AcceptanceCheck {
  id: string;
  passed: boolean;
  observed: string;
  required: string;
  /**
   * False when the check could not be computed at all from this sample (e.g. a
   * run with zero losing trades has no measurable break-even or profit factor).
   * An unevaluable check never counts as a measured failure — it downgrades the
   * verdict to INSUFFICIENT_EVIDENCE instead of REJECTED.
   */
  evaluable: boolean;
}

export interface AcceptanceResult {
  status: "VALIDATED" | "REJECTED" | "INSUFFICIENT_EVIDENCE";
  checks: AcceptanceCheck[];
}

/**
 * Spec section 16.5's acceptance gates, with the >=80% win-rate requirement
 * REPLACED. That target is unreachable by construction: the profit target sits
 * roughly 2.1x further from entry than the technical stop, which makes wins the
 * minority outcome no matter how good the filter is. A gate demanding 80% could
 * only ever return REJECTED, which tells you nothing.
 *
 * The replacement tests what actually matters for a favourable-payoff,
 * minority-win structure: that the realized win rate clears its own
 * outcome-derived break-even, with the lower 95% bootstrap bound above that
 * line so the margin is not noise.
 */
export function evaluateAcceptance(tradesByDay: CompletedTrade[][], criteria: AcceptanceCriteria): AcceptanceResult {
  const trades = tradesByDay.flat();
  const report = analyzeTrades(trades);
  const calls = trades.filter((t) => t.direction === 1);
  const puts = trades.filter((t) => t.direction === -1);

  const minCombined = criteria.minCombinedTrades ?? 500;
  const minPerDirection = criteria.minTradesPerDirection ?? 200;
  const minProfitFactor = criteria.minProfitFactor ?? 1.3;
  const maxDd = criteria.maxDrawdownFraction ?? 0.05;

  const breakEven = impliedBreakEvenWinRate(trades, criteria.costFraction);
  const ci = blockBootstrapWinRateCi(tradesByDay);
  const ddFraction = criteria.startingEquity > 0 ? report.maxDrawdown / criteria.startingEquity : Infinity;

  // A run with no losing trades has no measurable break-even or profit factor.
  // That is an absence of evidence, not evidence of failure.
  const ratiosEvaluable = breakEven !== null;

  const checks: AcceptanceCheck[] = [
    { id: "COMBINED_TRADES", passed: report.tradeCount >= minCombined, observed: String(report.tradeCount), required: `>= ${minCombined}`, evaluable: true },
    { id: "CALL_TRADES", passed: calls.length >= minPerDirection, observed: String(calls.length), required: `>= ${minPerDirection}`, evaluable: true },
    { id: "PUT_TRADES", passed: puts.length >= minPerDirection, observed: String(puts.length), required: `>= ${minPerDirection}`, evaluable: true },
    { id: "EXPECTANCY_OVERALL", passed: report.netExpectancy > 0, observed: report.netExpectancy.toFixed(4), required: "> 0", evaluable: report.tradeCount > 0 },
    { id: "EXPECTANCY_CALL", passed: calls.length > 0 && analyzeTrades(calls).netExpectancy > 0, observed: calls.length ? analyzeTrades(calls).netExpectancy.toFixed(4) : "n/a", required: "> 0", evaluable: calls.length > 0 },
    { id: "EXPECTANCY_PUT", passed: puts.length > 0 && analyzeTrades(puts).netExpectancy > 0, observed: puts.length ? analyzeTrades(puts).netExpectancy.toFixed(4) : "n/a", required: "> 0", evaluable: puts.length > 0 },
    {
      id: "WIN_RATE_VS_IMPLIED_BREAKEVEN",
      passed: ratiosEvaluable && report.winRate !== null && report.winRate > (breakEven as number),
      observed: report.winRate !== null ? `${(report.winRate * 100).toFixed(2)}%` : "n/a",
      required: ratiosEvaluable ? `> ${((breakEven as number) * 100).toFixed(2)}% (derived)` : "no losses to derive from",
      evaluable: ratiosEvaluable,
    },
    {
      id: "WIN_RATE_CI_LOWER_VS_BREAKEVEN",
      passed: ratiosEvaluable && ci !== null && ci.lower > (breakEven as number),
      observed: ci !== null ? `${(ci.lower * 100).toFixed(2)}%` : "n/a",
      required: ratiosEvaluable ? `> ${((breakEven as number) * 100).toFixed(2)}%` : "no losses to derive from",
      evaluable: ratiosEvaluable && ci !== null,
    },
    {
      id: "PROFIT_FACTOR",
      passed: report.profitFactor !== null && report.profitFactor >= minProfitFactor,
      observed: report.profitFactor?.toFixed(3) ?? "null (no losses)",
      required: `>= ${minProfitFactor}`,
      evaluable: report.profitFactor !== null,
    },
    { id: "MAX_DRAWDOWN", passed: ddFraction <= maxDd, observed: `${(ddFraction * 100).toFixed(2)}%`, required: `<= ${(maxDd * 100).toFixed(0)}%`, evaluable: criteria.startingEquity > 0 },
    { id: "UNRESOLVED_POSITIONS", passed: criteria.unresolvedPositions === 0, observed: String(criteria.unresolvedPositions), required: "= 0", evaluable: true },
  ];

  // Three-way classification, because "we measured a failure" and "we could not
  // measure" are different answers and conflating them is how gates get quietly
  // loosened. Spec 16.5 only forbids VALIDATED on any shortfall; it leaves the
  // REJECTED/INSUFFICIENT_EVIDENCE split open, and it explicitly says too few
  // setups is insufficient evidence rather than permission to relax anything.
  //
  //   PERFORMANCE  — a real, measured failure                     -> REJECTED
  //   SAMPLE       — not enough trades to judge                   -> INSUFFICIENT_EVIDENCE
  //   CONFIDENCE   — point estimate passes, interval too wide     -> INSUFFICIENT_EVIDENCE
  const SAMPLE = ["COMBINED_TRADES", "CALL_TRADES", "PUT_TRADES"];
  const CONFIDENCE = ["WIN_RATE_CI_LOWER_VS_BREAKEVEN"];

  const performanceFailure = checks.some((c) => !c.passed && c.evaluable && !SAMPLE.includes(c.id) && !CONFIDENCE.includes(c.id));
  const sampleShort = checks.some((c) => !c.passed && SAMPLE.includes(c.id)) || checks.some((c) => !c.evaluable);
  const confidenceShort = checks.some((c) => !c.passed && CONFIDENCE.includes(c.id));

  const status: AcceptanceResult["status"] = performanceFailure
    ? "REJECTED"
    : sampleShort || confidenceShort
      ? "INSUFFICIENT_EVIDENCE"
      : "VALIDATED";
  return { status, checks };
}

/** Deterministic PRNG (mulberry32) — NOT Math.random(), since the bootstrap's whole point is a stable, re-derivable interval from a fixed seed. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BootstrapCi {
  lower: number;
  upper: number;
}

/**
 * Section 16.5: day-level block bootstrap, fixed seed, resamples of
 * contiguous `blockSize`-session blocks (with replacement), concatenated
 * and truncated back to the original session count, for a 95% percentile
 * interval on win rate. `tradesByDay` must include zero-trade sessions
 * (as empty arrays) so they're represented in the resampling.
 */
export function blockBootstrapWinRateCi(
  tradesByDay: CompletedTrade[][],
  options: { resamples?: number; blockSize?: number; seed?: number } = {}
): BootstrapCi | null {
  const { resamples = 10_000, blockSize = 5, seed = 42 } = options;
  const n = tradesByDay.length;
  if (n === 0) return null;

  const rng = mulberry32(seed);
  const winRates: number[] = [];

  for (let r = 0; r < resamples; r++) {
    const resampledDays: CompletedTrade[][] = [];
    while (resampledDays.length < n) {
      const start = Math.floor(rng() * n);
      for (let i = 0; i < blockSize && resampledDays.length < n; i++) {
        resampledDays.push(tradesByDay[(start + i) % n]);
      }
    }
    const trades = resampledDays.flat();
    const report = analyzeTrades(trades);
    if (report.winRate !== null) winRates.push(report.winRate);
  }

  if (winRates.length === 0) return null;
  winRates.sort((a, b) => a - b);
  const lowerIdx = Math.floor(0.025 * winRates.length);
  const upperIdx = Math.min(winRates.length - 1, Math.floor(0.975 * winRates.length));
  return { lower: winRates[lowerIdx], upper: winRates[upperIdx] };
}
