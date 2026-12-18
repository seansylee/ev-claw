import { describe, expect, it } from "vitest";
import { aggregateCompletedBars } from "./candleAggregator.js";
import type { Bar } from "../types.js";

/** Builds a 1m bar labeled `minutesSinceOpen` minutes after 09:30 ET, on `dateEt`, converting to UTC with a fixed ET offset (5 = EST, 4 = EDT) to avoid depending on the test runner's own TZ. */
function barAt(dateEt: string, minutesSinceOpen: number, offsetHours: number, close: number): Bar {
  const totalMinutesEt = 9 * 60 + 30 + minutesSinceOpen;
  const utcMinutes = totalMinutesEt + offsetHours * 60;
  const hh = String(Math.floor(utcMinutes / 60)).padStart(2, "0");
  const mm = String(utcMinutes % 60).padStart(2, "0");
  return { time: `${dateEt}T${hh}:${mm}:00Z`, open: close - 0.1, high: close + 0.1, low: close - 0.2, close, volume: 1 };
}

function session(dateEt: string, offsetHours: number, fromMinute: number, toMinute: number): Bar[] {
  const bars: Bar[] = [];
  for (let m = fromMinute; m <= toMinute; m++) bars.push(barAt(dateEt, m, offsetHours, 100 + m));
  return bars;
}

describe("aggregateCompletedBars", () => {
  it("matches spec section 3.2's 10:07 example: 30m/15m end at 10:00, 5m ends at 10:05", () => {
    const bars1m = session("2026-01-20", 5, 1, 37); // EST session, 09:31..10:07

    const bars30 = aggregateCompletedBars(bars1m, 30);
    expect(bars30).toHaveLength(1);
    expect(bars30[0].time).toBe("2026-01-20T15:00:00Z"); // 10:00 ET in EST

    const bars15 = aggregateCompletedBars(bars1m, 15);
    expect(bars15.map((b) => b.time)).toEqual(["2026-01-20T14:45:00Z", "2026-01-20T15:00:00Z"]);

    const bars5 = aggregateCompletedBars(bars1m, 5);
    expect(bars5).toHaveLength(7); // 09:35, 09:40, ..., 10:05
    expect(bars5[bars5.length - 1].time).toBe("2026-01-20T15:05:00Z");
  });

  it("never emits the currently-forming (incomplete) final bucket", () => {
    const bars1m = session("2026-01-20", 5, 1, 37);
    const bars30 = aggregateCompletedBars(bars1m, 30);
    // Only one 30m bucket (closing 10:00); the 10:00-10:30 bucket has only
    // 7 bars (minutes 31-37) so far and must not appear.
    expect(bars30.map((b) => b.time)).not.toContain("2026-01-20T15:30:00Z");
  });

  it("aggregates open/high/low/close/volume correctly for a complete bucket", () => {
    const bars1m = session("2026-01-20", 5, 1, 5); // exactly one 5m bucket
    const bars5 = aggregateCompletedBars(bars1m, 5);
    expect(bars5).toHaveLength(1);
    const b = bars5[0];
    expect(b.open).toBeCloseTo(100 + 1 - 0.1, 6); // first bar's open
    expect(b.close).toBeCloseTo(100 + 5, 6); // last bar's close
    expect(b.high).toBeCloseTo(100 + 5 + 0.1, 6); // max high
    expect(b.low).toBeCloseTo(100 + 1 - 0.2, 6); // min low
    expect(b.volume).toBe(5); // sum of 5 bars' volume=1 each
  });

  it("correctly handles the EDT offset for a summer session", () => {
    const bars1m = session("2026-07-06", 4, 1, 30); // EDT session, 09:31..10:00
    const bars30 = aggregateCompletedBars(bars1m, 30);
    expect(bars30).toHaveLength(1);
    expect(bars30[0].time).toBe("2026-07-06T14:00:00Z"); // 10:00 ET in EDT (UTC-4)
  });

  it("never fabricates a bucket across a missing (gapped) 1-minute bar", () => {
    const withoutGap = session("2026-01-20", 5, 1, 15);
    const afterGap = session("2026-01-20", 5, 17, 30); // minute 16 missing
    const bars1m = [...withoutGap, ...afterGap];

    const bars15 = aggregateCompletedBars(bars1m, 15);
    // First bucket (minutes 1-15) is contiguous and complete.
    expect(bars15.map((b) => b.time)).toEqual(["2026-01-20T14:45:00Z"]);

    const bars30 = aggregateCompletedBars(bars1m, 30);
    // The post-gap run (minutes 17-30) is only 14 bars, well short of 30 — excluded.
    expect(bars30).toHaveLength(0);
  });

  it("throws if the input spans more than one session (never combine sessions)", () => {
    const day1 = session("2026-01-20", 5, 1, 30);
    const day2 = session("2026-01-21", 5, 1, 5);
    expect(() => aggregateCompletedBars([...day1, ...day2], 30)).toThrow(/same regular session/);
  });

  it("returns an empty array for no input", () => {
    expect(aggregateCompletedBars([], 5)).toEqual([]);
  });
});
