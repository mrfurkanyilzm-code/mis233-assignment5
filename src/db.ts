// Muhammet Furkan Yılmaz - 2024502108
import { drizzle } from "drizzle-orm/libsql";
import { migrate as runMigrations } from "drizzle-orm/libsql/migrator";
import { createClient } from "@libsql/client";
import type { Client } from "@libsql/client";
import * as schema from "./schema.ts";
import { Pool } from "./pool.ts";

export type Db = ReturnType<typeof createDb>;

/** Open a database. Tests pass "file::memory:" or a temporary file. */
export function createDb(url: string, poolSize = 3, authToken?: string) {
  const clients = Array.from(
    { length: poolSize },
    () => createClient({ url, ...(authToken ? { authToken } : {}) }),
  );
  const pool = new Pool<Client>(clients);
  const client = clients[0];
  const db = drizzle(client, { schema });
  return { db, client, clients, pool, url };
}

/** Apply WAL settings and the checked-in Drizzle migrations. */
export async function migrate(database: Db) {
  if (database.url.startsWith("file:") && database.url !== "file::memory:") {
    for (const client of database.clients) {
      await client.execute("PRAGMA journal_mode=WAL");
      await client.execute("PRAGMA busy_timeout=5000");
    }
  }

  await database.pool.use(async (client) => {
    await runMigrations(drizzle(client, { schema }), {
      migrationsFolder: "./drizzle",
    });
  });
}
