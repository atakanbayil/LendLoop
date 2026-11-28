/** WF2 runs at 09:00; a run with no finish record by 10:30 is shown as missed. */
export const MISSED_AFTER_MINUTES = 10 * 60 + 30;

export function isRunMissed(minutesOfDay: number, finishedToday: boolean): boolean {
  return minutesOfDay >= MISSED_AFTER_MINUTES && !finishedToday;
}
