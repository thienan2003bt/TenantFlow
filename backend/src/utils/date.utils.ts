/** Returns the latest timestamp without mutating any supplied Date. */
export function getLatestDate(date: Date, ...otherDates: Date[]): Date {
  return new Date(Math.max(date.getTime(), ...otherDates.map((otherDate) => otherDate.getTime())));
}
