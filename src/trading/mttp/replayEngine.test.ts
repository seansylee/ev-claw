import { describe, expect, it } from "vitest";
import {
  createReplayExecutionAdapter,
  dedupeReplayEvents,
  emptyReplayDataset,
  prepareReplayEvents,
  sortReplayEvents,
  visibleAsOf,
  type ReplayEvent,
} from "./replayEngine.js";

function ev(id: string, type: ReplayEvent["type"], ts: number, sourceSequence?: number): ReplayEvent {
  return { id, type, availabilityTimestampMs: ts, sourceSequence, payload: { id } };
}

describe("dedupeReplayEvents", () => {
  it("keeps only the first occurrence of each id, preserving order", () => {
    const events = [ev("a", "BAR", 100), ev("b", "QUOTE", 100), ev("a", "BAR", 100)];
    const result = dedupeReplayEvents(events);
    expect(result.map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("sortReplayEvents", () => {
  it("sorts by availability timestamp first", () => {
    const events = [ev("late", "BAR", 200), ev("early", "BAR", 100)];
    expect(sortReplayEvents(events).map((e) => e.id)).toEqual(["early", "late"]);
  });

  it("uses a shared source sequence as the tie-break when both events have one", () => {
    const events = [ev("second", "BAR", 100, 2), ev("first", "QUOTE", 100, 1)];
    expect(sortReplayEvents(events).map((e) => e.id)).toEqual(["first", "second"]);
  });

  it("falls back to fixed type priority (fill, quote, bar, timer) when sequence numbers aren't comparable", () => {
    const events = [ev("timer", "TIMER", 100), ev("bar", "BAR", 100), ev("fill", "FILL", 100), ev("quote", "QUOTE", 100)];
    expect(sortReplayEvents(events).map((e) => e.id)).toEqual(["fill", "quote", "bar", "timer"]);
  });

  it("is stable (preserves original order) for a full tie (same timestamp, same type, no sequence)", () => {
    const events = [ev("x", "BAR", 100), ev("y", "BAR", 100), ev("z", "BAR", 100)];
    expect(sortReplayEvents(events).map((e) => e.id)).toEqual(["x", "y", "z"]);
  });

  it("mixed: one pair shares a sequence, another doesn't — only the comparable pair uses it", () => {
    const events = [ev("b", "TIMER", 100, 5), ev("a", "FILL", 100), ev("c", "BAR", 100, 1)];
    // "a" has no sequence -> compared to b/c via type priority only when the OTHER side also lacks one;
    // b and c both HAVE sequences (5 vs 1) so they order c before b by sequence; a (FILL, no seq) vs either
    // falls back to type priority (FILL=0 beats TIMER=3 and BAR=2).
    const sorted = sortReplayEvents(events).map((e) => e.id);
    expect(sorted.indexOf("a")).toBeLessThan(sorted.indexOf("b"));
    expect(sorted.indexOf("c")).toBeLessThan(sorted.indexOf("b"));
  });
});

describe("visibleAsOf", () => {
  it("excludes events whose availability timestamp is still in the future", () => {
    const events = [ev("past", "BAR", 100), ev("future", "BAR", 200)];
    expect(visibleAsOf(events, 150).map((e) => e.id)).toEqual(["past"]);
  });

  it("includes an event exactly at the boundary (inclusive)", () => {
    const events = [ev("exact", "BAR", 100)];
    expect(visibleAsOf(events, 100)).toHaveLength(1);
  });
});

describe("prepareReplayEvents (dedupe then sort)", () => {
  it("is deterministic regardless of input order — same event set, different shuffles, same output", () => {
    const base = [ev("fill", "FILL", 100), ev("quote", "QUOTE", 100), ev("bar", "BAR", 100), ev("timer", "TIMER", 100)];
    const shuffled1 = [base[2], base[0], base[3], base[1]];
    const shuffled2 = [base[3], base[1], base[0], base[2]];

    const result1 = prepareReplayEvents(shuffled1).map((e) => e.id);
    const result2 = prepareReplayEvents(shuffled2).map((e) => e.id);
    expect(result1).toEqual(result2);
    expect(result1).toEqual(["fill", "quote", "bar", "timer"]);
  });

  it("a duplicate appearing out of order doesn't survive to affect the final tie-break order", () => {
    const events = [ev("bar", "BAR", 100), ev("fill", "FILL", 100), ev("bar", "BAR", 100)]; // duplicate "bar" inserted between
    const result = prepareReplayEvents(events).map((e) => e.id);
    expect(result).toEqual(["fill", "bar"]);
  });
});

describe("createReplayExecutionAdapter", () => {
  it("reads whatever is currently in the mutable dataset/clock, not a frozen snapshot", async () => {
    const dataset = emptyReplayDataset();
    const clock = { current: new Date("2026-01-20T15:00:00Z") };
    const adapter = createReplayExecutionAdapter(dataset, clock);

    expect(adapter.clock.now()).toEqual(new Date("2026-01-20T15:00:00Z"));
    expect(await adapter.quotes.getUnderlyingMid("SPY")).toBeUndefined();

    // Mutate after adapter creation -- the adapter must reflect the update, not a stale copy.
    clock.current = new Date("2026-01-20T15:05:00Z");
    dataset.underlyingMid.set("SPY", 601.5);
    expect(adapter.clock.now()).toEqual(new Date("2026-01-20T15:05:00Z"));
    expect(await adapter.quotes.getUnderlyingMid("SPY")).toBe(601.5);
  });

  it("fetchContracts looks up by symbol+type key, empty array when nothing is loaded", async () => {
    const dataset = emptyReplayDataset();
    const adapter = createReplayExecutionAdapter(dataset, { current: new Date() });
    expect(await adapter.fetchContracts("SPY", "CALL", "2026-01-21")).toEqual([]);

    const contract = {
      contractId: "c1",
      symbol: "SPY" as const,
      type: "CALL" as const,
      strike: 595,
      expiration: "2026-01-21",
      delta: 0.7,
      bid: 2.95,
      ask: 3.0,
      askSize: 10,
      multiplier: 100 as const,
      quoteTimestamp: "2026-01-20T15:00:00Z",
    };
    dataset.contractsBySymbolType.set("SPY|CALL", [contract]);
    expect(await adapter.fetchContracts("SPY", "CALL", "2026-01-21")).toEqual([contract]);
  });
});
