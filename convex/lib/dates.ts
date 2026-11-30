// The one place for date logic (ADR-19). Everything else calls these helpers.
//
// - A date is a calendar day, "yyyy-mm-dd", with no time and no timezone.
//   Fixed-width ISO days sort as strings, so comparing two of them with < or <=
//   is exact; isBefore and isOnOrBefore name that rule.
// - "Today" is the calendar day in APP_TIMEZONE (default Europe/Istanbul).
// - A loan is the closed range [startDate, endDate]: both days belong to it.
//   Its length is the number of days counting both ends (loanDays), at most
//   MAX_LOAN_DAYS. It is overdue from the day after endDate.
// - Day arithmetic is done on UTC midnights, which have no DST, so adding a day
//   always moves the calendar by exactly one day.

/** A loan lasts at most this many days, first and last day included. A product decision, not from the assignment. */
export const MAX_LOAN_DAYS = 30;

const DAY_MS = 86_400_000;

function utcMidnight(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

export function isISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function isBefore(a: string, b: string): boolean {
  return a < b;
}

export function isOnOrBefore(a: string, b: string): boolean {
  return a <= b;
}

export function todayIn(timeZone: string, now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function appTimeZone(): string {
  return process.env.APP_TIMEZONE || "Europe/Istanbul";
}

export function appToday(now = Date.now()): string {
  return todayIn(appTimeZone(), now);
}

export function addDays(isoDate: string, days: number): string {
  const shifted = new Date(utcMidnight(isoDate) + days * DAY_MS);
  const nextYear = shifted.getUTCFullYear();
  const nextMonth = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const nextDay = String(shifted.getUTCDate()).padStart(2, "0");
  return `${nextYear}-${nextMonth}-${nextDay}`;
}

/** Calendar days from `startDate` to `endDate`: 0 for the same day, negative when end is earlier. */
export function daySpan(startDate: string, endDate: string): number {
  return Math.round((utcMidnight(endDate) - utcMidnight(startDate)) / DAY_MS);
}

/** Days in the closed range [startDate, endDate], both ends counted. */
export function loanDays(startDate: string, endDate: string): number {
  return daySpan(startDate, endDate) + 1;
}

/** The last end date a loan starting on `startDate` may have. */
export function latestEnd(startDate: string): string {
  return addDays(startDate, MAX_LOAN_DAYS - 1);
}

/** True when two calendar days are at most one day apart (clock skew and the midnight edge). */
export function isWithinOneDay(a: string, b: string): boolean {
  return Math.abs(daySpan(a, b)) <= 1;
}

export function overlaps(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string },
): boolean {
  return isOnOrBefore(a.startDate, b.endDate) && isOnOrBefore(b.startDate, a.endDate);
}

/** Minutes since midnight in a timezone. 10:30 is 630. */
export function minutesOfDay(timeZone: string, now = Date.now()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  let hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(
    parts.find((part) => part.type === "minute")?.value ?? "0",
  );
  if (hour === 24) hour = 0;
  return hour * 60 + minute;
}
