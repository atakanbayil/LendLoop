import { appToday, isISODate, isWithinOneDay } from "./dates";
import { fail } from "./functions";

/**
 * ADR-18: time-dependent queries take `today` from the client instead of reading
 * the clock, so Convex re-runs them when the argument changes at midnight.
 * The server only checks that the value is a real date within one day of its
 * own (clock skew and the midnight edge). This check is the only clock read in
 * a query; mutations keep using server time for every guard.
 */
export function requireToday(today: string): string {
  if (!isISODate(today) || !isWithinOneDay(appToday(), today)) {
    fail("INVALID_INPUT", "Refresh the page: the date is out of range.");
  }
  return today;
}
