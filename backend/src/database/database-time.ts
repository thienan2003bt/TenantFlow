import type { EntityManager } from "typeorm";

/** Samples the current PostgreSQL clock through the supplied transaction manager. */
export async function databaseNow(manager: EntityManager): Promise<Date> {
  const rows: { now: Date }[] = await manager.query<{ now: Date }[]>(
    "SELECT date_trunc('milliseconds', clock_timestamp()) AS now",
  );
  return rows[0].now;
}

/** Returns the latest timestamp without mutating any supplied Date. */
export function latestDate(first: Date, ...others: Date[]): Date {
  return new Date(Math.max(first.getTime(), ...others.map((date) => date.getTime())));
}
