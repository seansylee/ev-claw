/**
 * ET-aware market timing checks for the MTTP playbook's rules (section 5:
 * entry window 10:00-11:30 ET; section 8: flat by 3:30 PM ET). Uses
 * Intl.DateTimeFormat with an explicit America/New_York timeZone, which
 * handles EST/EDT transitions correctly without a timezone library.
 *
 * KNOWN LIMITATION: this checks weekday + time-of-day only. It does not
 * know about market holidays (Thanksgiving, Christmas, etc.) — on a holiday
 * this will think the market is open. There's no holiday calendar wired in.
 */

function etParts(now: Date): { weekday: string; hour: number; minute: number } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    weekday: get("weekday"),
    hour: Number(get("hour")) % 24, // "24" at midnight with hour12:false
    minute: Number(get("minute")),
  };
}

function minutesSinceMidnightEt(now: Date): number {
  const { hour, minute } = etParts(now);
  return hour * 60 + minute;
}

export function isWeekday(now: Date): boolean {
  return !["Sat", "Sun"].includes(etParts(now).weekday);
}

/** Regular session: 9:30 AM - 4:00 PM ET. */
export function isMarketHours(now: Date): boolean {
  if (!isWeekday(now)) return false;
  const m = minutesSinceMidnightEt(now);
  return m >= 9 * 60 + 30 && m < 16 * 60;
}

/** Playbook section 5: entry window is 10:00-11:30 AM ET. */
export function isEntryWindow(now: Date): boolean {
  if (!isWeekday(now)) return false;
  const m = minutesSinceMidnightEt(now);
  return m >= 10 * 60 && m < 11 * 60 + 30;
}

/** Playbook section 8: force-flat at 3:30 PM ET. */
export function isPastFlatTime(now: Date): boolean {
  if (!isWeekday(now)) return false;
  return minutesSinceMidnightEt(now) >= 15 * 60 + 30;
}

/** Today's ET calendar date as YYYY-MM-DD — used to key the daily trade-count reset. */
export function todayEtDateString(now: Date): string {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }); // en-CA = YYYY-MM-DD
  return formatter.format(now);
}

/**
 * Today's 9:30 AM ET, as a UTC Date — the start of the regular session, used
 * to fetch only today's bars (so session VWAP isn't computed across days).
 * Determines EST vs. EDT by probing the UTC offset at local noon on that
 * calendar date, avoiding any DST-transition-boundary edge cases.
 */
export function todayMarketOpenUtc(now: Date): Date {
  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(dateParts.find((p) => p.type === type)?.value ?? "0");
  const year = get("year");
  const month = get("month");
  const day = get("day");

  const noonProbe = new Date(Date.UTC(year, month - 1, day, 16, 0, 0)); // ~noon ET regardless of DST
  const offsetPart = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "shortOffset",
  })
    .formatToParts(noonProbe)
    .find((p) => p.type === "timeZoneName")?.value;
  const offsetHours = Number(offsetPart?.replace("GMT", "") ?? "-5"); // e.g. "-4" (EDT) or "-5" (EST)

  const utcMinutesFor930 = 9 * 60 + 30 - offsetHours * 60;
  return new Date(Date.UTC(year, month - 1, day, Math.floor(utcMinutesFor930 / 60), utcMinutesFor930 % 60, 0));
}
