// Muhammet Furkan Yılmaz - 2024502108
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import type { Db } from "./db.ts";
import * as schema from "./schema.ts";
import { tasks, users } from "./schema.ts";

export async function compareNPlusOneQueryCounts(db: Db, userId: number) {
  const nPlusOne = await db.pool.use(async (client) => {
    const database = drizzle(client, { schema });
    const activeTasks = await database.select({
      id: tasks.id,
      userId: tasks.userId,
    }).from(tasks).where(
      and(eq(tasks.userId, userId), isNull(tasks.deletedAt)),
    );
    for (const task of activeTasks) {
      await database.select({ email: users.email }).from(users).where(
        eq(users.id, task.userId),
      ).limit(1);
    }
    return { queryCount: activeTasks.length + 1, rowCount: activeTasks.length };
  });

  const joined = await db.pool.use((client) =>
    drizzle(client, { schema }).select({
      taskId: tasks.id,
      email: users.email,
    }).from(tasks).innerJoin(users, eq(users.id, tasks.userId)).where(
      and(eq(tasks.userId, userId), isNull(tasks.deletedAt)),
    )
  );

  return {
    nPlusOne,
    joined: { queryCount: 1, rowCount: joined.length },
  };
}
