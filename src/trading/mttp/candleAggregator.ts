/**
 * MTTP v4.0 spec section 3.2: builds completed, exchange-anchored (09:30 ET,
 * not midnight) 5m/15m/30m bars from a single session's finalized 1m
 * stream, rather than trusting a data provider's own higher-timeframe bar
 * boundaries. "A bar labeled 10:00 contains trades from 09:59:00 inclusive
 * through 10:00:00 exclusive" -- i.e. a bar's `time` is its CLOSE label, so
 * the first 1m bar of the regular session is labeled 09:31 and the first
 * 30m bucket closes at 10:00 (09:31..10:00 inclusive = 30 one-minute bars).
 *
 * A bucket is only emitted once it contains exactly `periodMinutes`
 * contiguous 1-minute bars ending on a period boundary. A currently-forming
 * bucket and a shortened terminal bucket on an early-close day are both
 * excluded by the SAME rule (neither has a full count) -- there is no need
 * to special-case "early close" here, since the spec treats both the same
 * way: never fabricate a complete bar from an incomplete set.
 */
import type { Bar } from "../types.js";

function etDateOf(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));
}

function etMinutesSinceOpen(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const hour = get("hour") % 24; // "24" at midnight with hour12:false
  const minute = get("minute");
  return hour * 60 + minute - (9 * 60 + 30);
}

/**
 * `bars1m` must be oldest-first, finalized 1-minute bars from a SINGLE
 * regular session (never combine sessions — throws if the bars span more
 * than one ET calendar date).
 */
export function aggregateCompletedBars(bars1m: Bar[], periodMinutes: number): Bar[] {
  if (bars1m.length === 0) return [];

  const sessionDate = etDateOf(bars1m[0].time);
  for (const b of bars1m) {
    if (etDateOf(b.time) !== sessionDate) {
      throw new Error("aggregateCompletedBars: bars1m must all belong to the same regular session");
    }
  }

  const out: Bar[] = [];
  let bucket: Bar[] = [];
  let expectedNext: number | undefined;

  for (const bar of bars1m) {
    const minutesSinceOpen = etMinutesSinceOpen(bar.time);
    if (expectedNext !== undefined && minutesSinceOpen !== expectedNext) {
      // A gap (missing bar) or out-of-order bar: whatever was accumulating
      // is no longer a contiguous run, so it can never become a valid
      // (never-fabricated) completed bucket. Restart from this bar.
      bucket = [];
    }
    bucket.push(bar);
    expectedNext = minutesSinceOpen + 1;

    if (minutesSinceOpen % periodMinutes === 0) {
      if (bucket.length === periodMinutes) {
        out.push({
          time: bar.time,
          open: bucket[0].open,
          high: Math.max(...bucket.map((b) => b.high)),
          low: Math.min(...bucket.map((b) => b.low)),
          close: bar.close,
          volume: bucket.reduce((s, b) => s + b.volume, 0),
        });
      }
      bucket = [];
      expectedNext = undefined;
    }
  }
  return out;
}
