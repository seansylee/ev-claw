import { describe, expect, it } from "vitest";
import { dropIncompleteLastBar } from "./robinhoodMarketData.js";
import type { Bar } from "./types.js";

function barAt(time: string): Bar {
  return { time, open: 1, high: 1, low: 1, close: 1, volume: 1 };
}

describe("dropIncompleteLastBar", () => {
  it("keeps the last bar when it has fully closed by now", () => {
    const bars = [barAt("2026-01-01T14:30:00Z"), barAt("2026-01-01T14:35:00Z")];
    const now = new Date("2026-01-01T14:40:01Z"); // 5m bar at 14:35 ends 14:40 — fully closed
    expect(dropIncompleteLastBar(bars, 5, now)).toHaveLength(2);
  });

  it("drops the last bar when it's still forming", () => {
    const bars = [barAt("2026-01-01T14:30:00Z"), barAt("2026-01-01T14:35:00Z")];
    const now = new Date("2026-01-01T14:37:00Z"); // 5m bar at 14:35 ends 14:40 — not yet closed
    const result = dropIncompleteLastBar(bars, 5, now);
    expect(result).toHaveLength(1);
    expect(result[0].time).toBe("2026-01-01T14:30:00Z");
  });

  it("keeps the last bar exactly at its close boundary (inclusive)", () => {
    const bars = [barAt("2026-01-01T14:30:00Z")];
    const now = new Date("2026-01-01T14:35:00Z"); // exactly when the 5m bar closes
    expect(dropIncompleteLastBar(bars, 5, now)).toHaveLength(1);
  });

  it("returns an empty array unchanged", () => {
    expect(dropIncompleteLastBar([], 5, new Date())).toEqual([]);
  });
});
