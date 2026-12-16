import { describe, expect, it } from "vitest";
import { isEntryWindow, isMarketHours, isPastFlatTime, isWeekday, todayEtDateString, todayMarketOpenUtc } from "./marketClock.js";

// Independent ground truth for weekday-ness, via the JS engine's own
// Date.getUTCDay() rather than a hardcoded assumption about the calendar —
// at 14:30 UTC the ET calendar date still matches the UTC calendar date
// (no midnight boundary crossing), so this is safe to use directly.
function findDateWithUtcDay(targetDay: number, year: number, month: number): Date {
  for (let day = 1; day <= 28; day++) {
    const d = new Date(Date.UTC(year, month, day, 14, 30));
    if (d.getUTCDay() === targetDay) return d;
  }
  throw new Error("no matching day found in range");
}

describe("isWeekday", () => {
  it("is true on a weekday", () => {
    const wednesday = findDateWithUtcDay(3, 2026, 0);
    expect(isWeekday(wednesday)).toBe(true);
  });

  it("is false on a Saturday and a Sunday", () => {
    const saturday = findDateWithUtcDay(6, 2026, 0);
    const sunday = findDateWithUtcDay(0, 2026, 0);
    expect(isWeekday(saturday)).toBe(false);
    expect(isWeekday(sunday)).toBe(false);
  });
});

describe("isMarketHours (9:30 AM - 4:00 PM ET)", () => {
  const wednesday = findDateWithUtcDay(3, 2026, 0); // 14:30 UTC = 9:30 EST in January

  it("is true right at 9:30 AM ET", () => {
    expect(isMarketHours(wednesday)).toBe(true);
  });

  it("is false just before 9:30 AM ET", () => {
    const before = new Date(wednesday.getTime() - 60_000);
    expect(isMarketHours(before)).toBe(false);
  });

  it("is false at exactly 4:00 PM ET (half-open interval)", () => {
    const close = new Date(wednesday.getTime() + 6.5 * 60 * 60 * 1000); // 9:30 + 6.5h = 16:00
    expect(isMarketHours(close)).toBe(false);
  });

  it("is false on the weekend even at a valid time-of-day", () => {
    const saturday = findDateWithUtcDay(6, 2026, 0);
    expect(isMarketHours(saturday)).toBe(false);
  });
});

describe("isEntryWindow (10:00-11:30 AM ET)", () => {
  const wednesday930 = findDateWithUtcDay(3, 2026, 0); // 9:30 AM ET

  it("is false before 10:00 AM ET", () => {
    expect(isEntryWindow(wednesday930)).toBe(false);
  });

  it("is true right at 10:00 AM ET", () => {
    const tenAm = new Date(wednesday930.getTime() + 30 * 60 * 1000);
    expect(isEntryWindow(tenAm)).toBe(true);
  });

  it("is true just before 11:30 AM ET", () => {
    const almostDone = new Date(wednesday930.getTime() + (1 * 60 + 59) * 60 * 1000); // 9:30 + 1:59 = 11:29
    expect(isEntryWindow(almostDone)).toBe(true);
  });

  it("is false at exactly 11:30 AM ET (half-open interval)", () => {
    const done = new Date(wednesday930.getTime() + 2 * 60 * 60 * 1000);
    expect(isEntryWindow(done)).toBe(false);
  });
});

describe("isPastFlatTime (3:30 PM ET)", () => {
  const wednesday930 = findDateWithUtcDay(3, 2026, 0);

  it("is false before 3:30 PM ET", () => {
    const noon = new Date(wednesday930.getTime() + 2.5 * 60 * 60 * 1000);
    expect(isPastFlatTime(noon)).toBe(false);
  });

  it("is true at exactly 3:30 PM ET", () => {
    const flatTime = new Date(wednesday930.getTime() + 6 * 60 * 60 * 1000); // 9:30 + 6h = 15:30
    expect(isPastFlatTime(flatTime)).toBe(true);
  });
});

describe("todayEtDateString", () => {
  it("returns the ET calendar date as YYYY-MM-DD", () => {
    const wednesday930 = findDateWithUtcDay(3, 2026, 0); // 14:30 UTC, January (EST) -> same UTC/ET calendar date
    expect(todayEtDateString(wednesday930)).toMatch(/^2026-01-\d{2}$/);
  });

  it("differs across a midnight-UTC boundary where ET is still the previous day", () => {
    // 02:00 UTC on Jan 2 is 21:00 ET on Jan 1 (EST, UTC-5) — still "yesterday" in ET.
    const earlyUtc = new Date(Date.UTC(2026, 0, 2, 2, 0, 0));
    expect(todayEtDateString(earlyUtc)).toBe("2026-01-01");
  });
});

describe("todayMarketOpenUtc", () => {
  it("returns 14:30 UTC for a January date (EST, UTC-5)", () => {
    const wednesday930 = findDateWithUtcDay(3, 2026, 0); // itself already 14:30 UTC = 9:30 EST
    const open = todayMarketOpenUtc(wednesday930);
    expect(open.toISOString()).toBe(wednesday930.toISOString());
  });

  it("returns 13:30 UTC for a July date (EDT, UTC-4)", () => {
    const julyDate = new Date(Date.UTC(2026, 6, 15, 18, 0, 0)); // some weekday afternoon in July
    const open = todayMarketOpenUtc(julyDate);
    expect(open.toISOString()).toBe("2026-07-15T13:30:00.000Z");
  });
});
