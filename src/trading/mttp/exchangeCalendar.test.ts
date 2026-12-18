import { describe, expect, it } from "vitest";
import {
  CalendarCoverageError,
  getEarlyCloseEt,
  isExchangeHoliday,
  isRegularTradingSession,
  isWeekendDate,
  nextRegularTradingSessionDate,
} from "./exchangeCalendar.js";

describe("isWeekendDate", () => {
  it("flags Saturday and Sunday", () => {
    expect(isWeekendDate("2026-07-04")).toBe(true); // Saturday
    expect(isWeekendDate("2026-07-05")).toBe(true); // Sunday
  });

  it("does not flag a weekday", () => {
    expect(isWeekendDate("2026-07-06")).toBe(false); // Monday
  });
});

describe("isExchangeHoliday", () => {
  it("is true for a full-closure holiday", () => {
    expect(isExchangeHoliday("2026-12-25")).toBe(true); // Christmas Day
    expect(isExchangeHoliday("2026-04-03")).toBe(true); // Good Friday
  });

  it("is false for an early-close day (the exchange is still open)", () => {
    expect(isExchangeHoliday("2026-11-27")).toBe(false); // day after Thanksgiving
  });

  it("is false for an ordinary trading day", () => {
    expect(isExchangeHoliday("2026-07-06")).toBe(false);
  });

  it("observes July 4 on the preceding Friday when July 4 falls on a Saturday", () => {
    expect(isExchangeHoliday("2026-07-03")).toBe(true);
    expect(isExchangeHoliday("2026-07-04")).toBe(false); // it's a Saturday anyway — not itself in the holiday table
  });
});

describe("getEarlyCloseEt", () => {
  it("returns the early-close time for a half day", () => {
    expect(getEarlyCloseEt("2026-11-27")).toBe("13:00");
  });

  it("is undefined for a full session or a full closure", () => {
    expect(getEarlyCloseEt("2026-07-06")).toBeUndefined();
    expect(getEarlyCloseEt("2026-12-25")).toBeUndefined();
  });
});

describe("isRegularTradingSession", () => {
  it("is false on weekends and full-closure holidays", () => {
    expect(isRegularTradingSession("2026-07-04")).toBe(false); // Saturday
    expect(isRegularTradingSession("2026-12-25")).toBe(false); // Christmas
  });

  it("is true on an early-close day", () => {
    expect(isRegularTradingSession("2026-11-27")).toBe(true);
  });

  it("is true on an ordinary weekday", () => {
    expect(isRegularTradingSession("2026-07-06")).toBe(true);
  });
});

describe("nextRegularTradingSessionDate", () => {
  it("returns the next calendar day when it's an ordinary weekday", () => {
    expect(nextRegularTradingSessionDate("2026-07-06")).toBe("2026-07-07");
  });

  it("skips a weekend: Friday signal -> Monday expiration", () => {
    // 2026-07-10 is a Friday.
    expect(nextRegularTradingSessionDate("2026-07-10")).toBe("2026-07-13");
  });

  it("skips a Monday holiday landing on a weekend-adjacent Friday signal: Friday -> Tuesday", () => {
    // 2026-01-16 is a Friday; Monday 2026-01-19 is MLK Day -> next session is Tuesday 2026-01-20.
    expect(nextRegularTradingSessionDate("2026-01-16")).toBe("2026-01-20");
  });

  it("treats an early-close day as a valid next session, not skipped", () => {
    // 2026-11-26 (Thanksgiving, full closure) -> next session is 2026-11-27, an early-close day.
    expect(nextRegularTradingSessionDate("2026-11-26")).toBe("2026-11-27");
  });

  it("throws past the table's coverage instead of silently assuming the market is open", () => {
    // 2027-12-31 is itself a valid (Friday) session, but the day after falls
    // outside the table's covered range and must not be silently treated as open.
    expect(() => nextRegularTradingSessionDate("2027-12-31")).toThrow(CalendarCoverageError);
  });
});
