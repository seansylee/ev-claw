/**
 * MTTP v4.0 spec section 6 item 5: block entries within an inclusive +/-15
 * minute window of a listed high-impact economic release (FOMC rate
 * decision, scheduled Fed chair press conference, CPI, PPI, PCE, GDP,
 * Employment Situation / nonfarm payrolls). "If calendar cannot be
 * verified, halt entries."
 *
 * There is no live economic-calendar vendor anywhere in this repo. This is
 * a MANUALLY MAINTAINED table, seeded from each agency's own published
 * schedule at the time this file was written (federalreserve.gov for FOMC;
 * bls.gov for CPI/PPI/Employment Situation; bea.gov for GDP/PCE) — see
 * `COVERAGE_END` below for exactly how far each release type is actually
 * populated. Coverage is DELIBERATELY UNEVEN:
 *   - FOMC rate decisions + press conferences: seeded for all of 2026-2027
 *     (the Fed publishes a full tentative year-ahead schedule).
 *   - Employment Situation (NFP): seeded for all of 2026.
 *   - CPI / PPI: seeded only through ~April 2026 — BLS's full-year schedule
 *     was not available at seed time.
 *   - PCE / GDP: NOT seeded at all — BEA's reported dates were internally
 *     inconsistent in the source used to write this file and were
 *     deliberately left out rather than risk a wrong date.
 * `isEventCalendarCurrent()` reports this honestly per release type so a
 * caller can treat "calendar not current for today" as its own halt reason,
 * per the spec's own instruction, rather than silently trading through an
 * untracked release.
 */

export type ReleaseType = "FOMC_RATE_DECISION" | "FOMC_PRESS_CONFERENCE" | "CPI" | "PPI" | "PCE" | "GDP" | "EMPLOYMENT_SITUATION";

export interface EconomicEvent {
  type: ReleaseType;
  /** ET calendar date, "YYYY-MM-DD". */
  dateEt: string;
  /** ET time of release, 24h "HH:MM". */
  timeEt: string;
}

/** Last date each release type is actually populated through. Empty string = not seeded at all. */
export const COVERAGE_END: Record<ReleaseType, string> = {
  FOMC_RATE_DECISION: "2027-11-17",
  FOMC_PRESS_CONFERENCE: "2027-11-17",
  EMPLOYMENT_SITUATION: "2026-12-04",
  CPI: "2026-04-10",
  PPI: "2026-04-14",
  PCE: "",
  GDP: "",
};

const FOMC_DECISION_DAYS_2026_2027 = [
  "2026-01-28",
  "2026-03-18",
  "2026-04-29",
  "2026-06-17",
  "2026-07-29",
  "2026-09-16",
  "2026-10-28",
  "2026-12-09",
  "2027-01-27",
  "2027-03-17",
  "2027-04-28",
  "2027-06-09",
  "2027-07-28",
  "2027-09-15",
  "2027-10-27",
  "2027-11-17",
];

const EMPLOYMENT_SITUATION_DAYS_2026 = [
  "2026-01-09",
  "2026-02-11",
  "2026-03-06",
  "2026-04-03",
  "2026-05-08",
  "2026-06-05",
  "2026-07-02",
  "2026-08-07",
  "2026-09-04",
  "2026-10-02",
  "2026-11-06",
  "2026-12-04",
];

const CPI_DAYS = ["2026-01-13", "2026-02-11", "2026-03-11", "2026-04-10"];
const PPI_DAYS = ["2026-01-14", "2026-02-27", "2026-03-18", "2026-04-14"];

const EVENTS: EconomicEvent[] = [
  ...FOMC_DECISION_DAYS_2026_2027.flatMap((dateEt): EconomicEvent[] => [
    { type: "FOMC_RATE_DECISION", dateEt, timeEt: "14:00" },
    { type: "FOMC_PRESS_CONFERENCE", dateEt, timeEt: "14:30" },
  ]),
  ...EMPLOYMENT_SITUATION_DAYS_2026.map((dateEt): EconomicEvent => ({ type: "EMPLOYMENT_SITUATION", dateEt, timeEt: "08:30" })),
  ...CPI_DAYS.map((dateEt): EconomicEvent => ({ type: "CPI", dateEt, timeEt: "08:30" })),
  ...PPI_DAYS.map((dateEt): EconomicEvent => ({ type: "PPI", dateEt, timeEt: "08:30" })),
];

/** Same offset-probing technique as marketClock.ts's todayMarketOpenUtc, generalized to an arbitrary ET time. */
function etDateTimeToUtc(dateEt: string, timeEt: string): Date {
  const [year, month, day] = dateEt.split("-").map(Number);
  const [hour, minute] = timeEt.split(":").map(Number);

  const noonProbe = new Date(Date.UTC(year, month - 1, day, 16, 0, 0)); // ~noon ET regardless of DST
  const offsetPart = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "shortOffset",
  })
    .formatToParts(noonProbe)
    .find((p) => p.type === "timeZoneName")?.value;
  const offsetHours = Number(offsetPart?.replace("GMT", "") ?? "-5");

  const utcMinutes = hour * 60 + minute - offsetHours * 60;
  return new Date(Date.UTC(year, month - 1, day, Math.floor(utcMinutes / 60), utcMinutes % 60, 0));
}

/**
 * True if `now` falls within `windowMinutes` (inclusive) of any listed
 * release's timestamp. Returns the event so a caller can log which one.
 */
export function getActiveEventBlackout(now: Date, windowMinutes = 15): EconomicEvent | undefined {
  const windowMs = windowMinutes * 60 * 1000;
  return EVENTS.find((e) => Math.abs(now.getTime() - etDateTimeToUtc(e.dateEt, e.timeEt).getTime()) <= windowMs);
}

/**
 * Whether the calendar has actual seeded data covering `todayEt` for every
 * release type the spec requires. False means "calendar cannot be
 * verified" for today — per spec section 6 item 5, the caller should treat
 * that as its own reason to halt new entries, independent of whether
 * `getActiveEventBlackout` found anything.
 */
export function isEventCalendarCurrent(todayEt: string): boolean {
  return (Object.keys(COVERAGE_END) as ReleaseType[]).every((type) => {
    const end = COVERAGE_END[type];
    return end !== "" && end >= todayEt;
  });
}
