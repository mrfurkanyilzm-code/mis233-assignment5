// Muhammet Furkan Yılmaz - 2024502108
import { count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { hashPassword } from "../src/auth.ts";
import { createDb, migrate } from "../src/db.ts";
import * as schema from "../src/schema.ts";
import { tasks, users } from "../src/schema.ts";

if (Deno.env.get("APP_ENV") === "production") {
  throw new Error("The seed script cannot run in production");
}

const database = createDb(Deno.env.get("DATABASE_URL") ?? "file:./tasks.db");
const demoUsers = [
  { email: "alice@example.com", password: "password123", role: "user" as const },
  { email: "admin@example.com", password: "admin1234", role: "admin" as const },
];

try {
  await migrate(database);
  const credentials = await Promise.all(
    demoUsers.map(async (user) => ({
      email: user.email,
      passwordHash: await hashPassword(user.password),
      role: user.role,
    })),
  );
  await database.pool.use(async (client) => {
    const db = drizzle(client, { schema });
    await db.insert(users).values(credentials).onConflictDoNothing();
    const seededUsers = await db.select({ id: users.id, email: users.email }).from(users)
      .where(eq(users.email, demoUsers[0].email))
      .limit(1);
    const seededAdmin = await db.select({ id: users.id, email: users.email }).from(users)
      .where(eq(users.email, demoUsers[1].email))
      .limit(1);
    const sampleUsers = [...seededUsers, ...seededAdmin];

    for (const [index, user] of sampleUsers.entries()) {
      const [existingTasks] = await db.select({ total: count() }).from(tasks).where(
        eq(tasks.userId, user.id),
      );
      if (existingTasks.total === 0) {
        await db.insert(tasks).values(
          Array.from({ length: 10 }, (_, taskIndex) => ({
            userId: user.id,
            title: `Sample task ${taskIndex + 1} for ${index === 0 ? "Alice" : "Admin"}`,
            status: (["todo", "in-progress", "done"] as const)[taskIndex % 3],
            priority: (["low", "medium", "high"] as const)[taskIndex % 3],
          })),
        );
      }
    }
  });
  console.log("Seeded demo users and sample tasks.");
} finally {
  await Promise.all(database.clients.map((client) => client.close()));
}
