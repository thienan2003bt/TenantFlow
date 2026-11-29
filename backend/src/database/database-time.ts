import type { EntityManager } from "typeorm";

/** Samples the current PostgreSQL clock through the supplied transaction manager. */
export async function getDatabaseTimestamp(manager: EntityManager): Promise<Date> {
  const rows: { now: Date }[] = await manager.query<{ now: Date }[]>(
    "SELECT date_trunc('milliseconds', clock_timestamp()) AS now",
  );
  return rows[0].now;
}
