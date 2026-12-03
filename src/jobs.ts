// Muhammet Furkan Yılmaz - 2024502108
import { and, eq, lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import type { Db } from "./db.ts";
import * as schema from "./schema.ts";
import { tasks } from "./schema.ts";

export async function purgeOldDone(db: Db, days = 30): Promise<number> {
  if (!Number.isFinite(days) || days < 0) {
    throw new RangeError("days must be a non-negative finite number");
  }
  const cutoff = Math.floor(Date.now() / 1000 - days * 24 * 60 * 60);
  const deleted = await db.pool.use((client) =>
    drizzle(client, { schema }).delete(tasks).where(
      and(eq(tasks.status, "done"), lt(tasks.createdAt, cutoff)),
    ).returning({ id: tasks.id })
  );
  return deleted.length;
}
