import { describe, expect, it } from "vitest";
import { getActiveEventBlackout, isEventCalendarCurrent } from "./eventCalendar.js";

describe("getActiveEventBlackout", () => {
  it("flags a time exactly at a seeded FOMC rate decision (2026-01-28 14:00 ET = 19:00 UTC, EST)", () => {
    const event = getActiveEventBlackout(new Date("2026-01-28T19:00:00Z"));
    expect(event?.type).toBe("FOMC_RATE_DECISION");
  });

  it("flags a time exactly 15 minutes before the decision (inclusive boundary)", () => {
    const event = getActiveEventBlackout(new Date("2026-01-28T18:45:00Z"));
    expect(event?.type).toBe("FOMC_RATE_DECISION");
  });

  it("does not flag a time 15 minutes and 1 second before the decision", () => {
    const event = getActiveEventBlackout(new Date("2026-01-28T18:44:59Z"));
    expect(event).toBeUndefined();
  });

  it("flags a time at the press conference, 30 minutes after the decision", () => {
    const event = getActiveEventBlackout(new Date("2026-01-28T19:30:00Z"));
    expect(event?.type).toBe("FOMC_PRESS_CONFERENCE");
  });

  it("flags a seeded Employment Situation (NFP) release at 08:30 ET", () => {
    // 2026-01-09 08:30 ET = 13:30 UTC (EST, -5).
    const event = getActiveEventBlackout(new Date("2026-01-09T13:30:00Z"));
    expect(event?.type).toBe("EMPLOYMENT_SITUATION");
  });

  it("correctly applies the EDT offset for a summer FOMC meeting (2026-06-17 14:00 ET = 18:00 UTC, EDT)", () => {
    const event = getActiveEventBlackout(new Date("2026-06-17T18:00:00Z"));
    expect(event?.type).toBe("FOMC_RATE_DECISION");
  });

  it("finds nothing on an ordinary day/time with no listed release", () => {
    const event = getActiveEventBlackout(new Date("2026-01-20T15:00:00Z"));
    expect(event).toBeUndefined();
  });
});

describe("isEventCalendarCurrent", () => {
  it("is false for every date, honestly, since GDP/PCE coverage is not seeded at all", () => {
    expect(isEventCalendarCurrent("2026-02-01")).toBe(false);
    expect(isEventCalendarCurrent("2026-12-01")).toBe(false);
  });
});
