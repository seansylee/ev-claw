/**
 * MTTP v4.0 spec section 2/9: exchange holidays, early closes, and
 * "next regular trading session" date logic (used for option expiration
 * selection — e.g. a Friday signal normally selects Monday expiration; if
 * Monday is a holiday, Tuesday).
 *
 * There is no exchange-calendar data vendor anywhere in this repo (confirmed
 * during planning) — this is a MANUALLY MAINTAINED static table for 2026-2027
 * only. Weekday/date math was verified against the shell `date` command and
 * a standard Easter algorithm (for Good Friday) when this file was written;
 * it is NOT sourced from an official NYSE calendar feed and must be reviewed
 * before this strategy is trusted with real signals in a year this table
 * doesn't cover, or if NYSE amends its schedule. Extend `HOLIDAYS` for future
 * years rather than assuming closure.
 *
 * Dates are ET calendar-date strings ("YYYY-MM-DD"), consistent with
 * marketClock.ts's todayEtDateString. All arithmetic here treats a date
 * string as a plain UTC-noon-anchored date — correct for calendar-date
 * weekday/day-increment purposes (this module never deals in times-of-day
 * across a DST boundary, unlike marketClock.ts).
 */

export interface Holiday {
  date: string;
  name: string;
  /** Early-close time, ET 24h "HH:MM", if the exchange is open but closes early. Absent = fully closed. */
  earlyCloseEt?: string;
}

const HOLIDAYS: Holiday[] = [
  { date: "2026-01-01", name: "New Year's Day" },
  { date: "2026-01-19", name: "Martin Luther King Jr. Day" },
  { date: "2026-02-16", name: "Washington's Birthday" },
  { date: "2026-04-03", name: "Good Friday" },
  { date: "2026-05-25", name: "Memorial Day" },
  { date: "2026-06-19", name: "Juneteenth" },
  { date: "2026-07-03", name: "Independence Day (observed, July 4 falls on Saturday)" },
  { date: "2026-09-07", name: "Labor Day" },
  { date: "2026-11-26", name: "Thanksgiving Day" },
  { date: "2026-11-27", name: "Day after Thanksgiving", earlyCloseEt: "13:00" },
  { date: "2026-12-24", name: "Christmas Eve", earlyCloseEt: "13:00" },
  { date: "2026-12-25", name: "Christmas Day" },
  { date: "2027-01-01", name: "New Year's Day" },
  { date: "2027-01-18", name: "Martin Luther King Jr. Day" },
  { date: "2027-02-15", name: "Washington's Birthday" },
  { date: "2027-03-26", name: "Good Friday" },
  { date: "2027-05-31", name: "Memorial Day" },
  { date: "2027-06-18", name: "Juneteenth (observed, June 19 falls on Saturday)" },
  { date: "2027-07-05", name: "Independence Day (observed, July 4 falls on Sunday)" },
  { date: "2027-09-06", name: "Labor Day" },
  { date: "2027-11-25", name: "Thanksgiving Day" },
  { date: "2027-11-26", name: "Day after Thanksgiving", earlyCloseEt: "13:00" },
  { date: "2027-12-24", name: "Christmas Day (observed, Dec 25 falls on Saturday)" },
];

const HOLIDAYS_BY_DATE = new Map(HOLIDAYS.map((h) => [h.date, h]));

/** Earliest/latest dates this table actually covers — used to fail loudly rather than silently assume "open". */
const COVERAGE_START = "2026-01-01";
const COVERAGE_END = "2027-12-31";

export class CalendarCoverageError extends Error {
  constructor(dateEt: string) {
    super(`Exchange calendar has no holiday data for ${dateEt} (table covers ${COVERAGE_START}..${COVERAGE_END})`);
    this.name = "CalendarCoverageError";
  }
}

function assertCovered(dateEt: string): void {
  if (dateEt < COVERAGE_START || dateEt > COVERAGE_END) {
    throw new CalendarCoverageError(dateEt);
  }
}

function weekdayOf(dateEt: string): number {
  // UTC-noon anchor: a calendar-date string has no time-of-day component to
  // get wrong, and noon avoids any accidental date rollover from DST math.
  return new Date(`${dateEt}T12:00:00Z`).getUTCDay(); // 0=Sun ... 6=Sat
}

export function isWeekendDate(dateEt: string): boolean {
  const day = weekdayOf(dateEt);
  return day === 0 || day === 6;
}

export function getHoliday(dateEt: string): Holiday | undefined {
  assertCovered(dateEt);
  return HOLIDAYS_BY_DATE.get(dateEt);
}

export function isExchangeHoliday(dateEt: string): boolean {
  const h = getHoliday(dateEt);
  return h !== undefined && h.earlyCloseEt === undefined;
}

export function getEarlyCloseEt(dateEt: string): string | undefined {
  return getHoliday(dateEt)?.earlyCloseEt;
}

/** A normal full session: a weekday that isn't a full-closure holiday (early closes still count as a session). */
export function isRegularTradingSession(dateEt: string): boolean {
  assertCovered(dateEt);
  return !isWeekendDate(dateEt) && !isExchangeHoliday(dateEt);
}

function addDays(dateEt: string, days: number): string {
  const d = new Date(`${dateEt}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Spec section 9: "Expiration must equal the next regular trading session
 * date, not simply tomorrow." Returns the first regular session strictly
 * after `dateEt`. A shortened early-close session still counts as "next
 * session" — only full closures are skipped.
 */
export function nextRegularTradingSessionDate(dateEt: string): string {
  let candidate = addDays(dateEt, 1);
  // Bounded loop: holiday clusters are never more than a handful of days.
  for (let i = 0; i < 10; i++) {
    if (isRegularTradingSession(candidate)) return candidate;
    candidate = addDays(candidate, 1);
  }
  throw new CalendarCoverageError(candidate);
}
