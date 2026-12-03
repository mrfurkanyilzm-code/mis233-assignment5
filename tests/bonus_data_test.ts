// Muhammet Furkan Yılmaz - 2024502108
import { assert, assertEquals } from "@std/assert";
import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "../src/schema.ts";
import { tasks, users } from "../src/schema.ts";
import { compareNPlusOneQueryCounts } from "../src/summary_benchmark.ts";
import { Pool } from "../src/pool.ts";
import { createTask, freshApp, registerAndLogin } from "./helpers.ts";

Deno.test("registration creates a welcome task within its transaction", async () => {
  await using app = await freshApp();
  await registerAndLogin(app, "welcome@example.com", "password123");

  const welcomeTasks = await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).select().from(tasks).where(
      eq(tasks.title, "Welcome!"),
    )
  );
  assertEquals(welcomeTasks.length, 1);
  assertEquals(welcomeTasks[0].userId, 1);
});

Deno.test("task transaction rolls back inserted rows on failure", async () => {
  await using app = await freshApp();
  await app.testDb.pool.use(async (client) => {
    const db = drizzle(client, { schema });
    try {
      await db.transaction(async (tx) => {
        const [user] = await tx.insert(users).values({
          email: "rollback@example.com",
          passwordHash: "hashed",
        }).returning();
        await tx.insert(tasks).values({ userId: user.id, title: "Will roll back" });
        throw new Error("force transaction rollback");
      });
      throw new Error("transaction unexpectedly succeeded");
    } catch (error) {
      assert(error instanceof Error);
      assertEquals(error.message, "force transaction rollback");
    }
  });

  const remainingUsers = await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).select().from(users).where(
      eq(users.email, "rollback@example.com"),
    )
  );
  const remainingTasks = await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).select().from(tasks).where(
      eq(tasks.title, "Will roll back"),
    )
  );
  assertEquals(remainingUsers, []);
  assertEquals(remainingTasks, []);
});

Deno.test("summary groups active task counts by status with one query", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "summary@example.com", "password123");
  await createTask(app, token, { title: "In progress", status: "in-progress" });
  await createTask(app, token, { title: "Done", status: "done" });
  const softDeletedResponse = await createTask(app, token, { title: "Deleted" });
  const softDeletedBody: unknown = await softDeletedResponse.json();
  assert(
    softDeletedBody !== null && typeof softDeletedBody === "object" &&
      "id" in softDeletedBody && typeof softDeletedBody.id === "number",
  );
  const deletedId = softDeletedBody.id;
  await app.request(`/api/tasks/${deletedId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });

  const summaryResponse = await app.request("/api/me/summary", {
    headers: { Authorization: `Bearer ${token}` },
  });
  assertEquals(summaryResponse.status, 200);
  assertEquals(await summaryResponse.json(), {
    todo: 1,
    "in-progress": 1,
    done: 1,
    total: 3,
  });

  const comparison = await compareNPlusOneQueryCounts(app.testDb, 1);
  assertEquals(comparison.nPlusOne.queryCount, 4);
  assertEquals(comparison.joined.queryCount, 1);
  assertEquals(comparison.nPlusOne.rowCount, 3);
  assertEquals(comparison.joined.rowCount, 3);

  const deletedVisible = await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).select().from(tasks).where(
      and(eq(tasks.userId, 1), isNull(tasks.deletedAt)),
    )
  );
  assertEquals(deletedVisible.length, 3);
});

Deno.test("pool limits 20 concurrent jobs to three active resources", async () => {
  await using app = await freshApp();
  assertEquals((await app.request("/health")).status, 200);

  const pool = new Pool([0, 1, 2]);
  let active = 0;
  let maxActive = 0;
  let completed = 0;
  await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      pool.use(async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        try {
          await new Promise<void>((resolve) => setTimeout(resolve, index % 3));
          completed++;
        } finally {
          active--;
        }
      })),
  );

  assertEquals(completed, 20);
  assert(maxActive <= 3);
});
