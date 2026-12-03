// Muhammet Furkan Yılmaz - 2024502108
import { drizzle } from "drizzle-orm/libsql";
import { createDb, migrate } from "../src/db.ts";
import * as schema from "../src/schema.ts";
import { tasks, users } from "../src/schema.ts";

const file = await Deno.makeTempFile({ suffix: ".db" });
const database = createDb(`file:${file}`);

async function seedData(): Promise<void> {
  await migrate(database);
  await database.pool.use(async (client) => {
    const db = drizzle(client, { schema });
    const userRows = await db.insert(users).values(
      Array.from({ length: 20 }, (_, index) => ({
        email: `bench-user-${index}@example.com`,
        passwordHash: "benchmark",
      })),
    ).returning({ id: users.id });

    const taskRows = Array.from({ length: 20_000 }, (_, index) => ({
      userId: userRows[index % userRows.length].id,
      title: `Benchmark task ${index + 1}`,
      status: (["todo", "in-progress", "done"] as const)[index % 3],
    }));
    for (let offset = 0; offset < taskRows.length; offset += 200) {
      await db.insert(tasks).values(taskRows.slice(offset, offset + 200));
    }
  });
}

async function measure(label: string): Promise<void> {
  const plan = await database.pool.use((client) =>
    client.execute({
      sql: "EXPLAIN QUERY PLAN SELECT * FROM tasks WHERE user_id = ? AND status = ?",
      args: [1, "done"],
    })
  );
  const start = performance.now();
  await database.pool.use((client) =>
    client.execute({
      sql: "SELECT * FROM tasks WHERE user_id = ? AND status = ?",
      args: [1, "done"],
    })
  );
  const elapsed = performance.now() - start;
  console.log(`${label} query plan: ${JSON.stringify(plan.rows)}`);
  console.log(`${label} execution time: ${elapsed.toFixed(3)} ms`);
}

try {
  await seedData();
  await database.pool.use((client) => client.execute("DROP INDEX idx_tasks_user_status"));
  await measure("WITHOUT idx_tasks_user_status");
  await database.pool.use((client) =>
    client.execute(
      "CREATE INDEX idx_tasks_user_status ON tasks(user_id, status)",
    )
  );
  await measure("WITH idx_tasks_user_status");
} finally {
  await Promise.all(database.clients.map((client) => client.close()));
  await Deno.remove(file);
}
