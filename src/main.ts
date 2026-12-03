// Muhammet Furkan Yılmaz - 2024502108
import { createApp } from "./app.ts";
import { createDb, migrate } from "./db.ts";
import { config } from "./config.ts";
import { purgeOldDone } from "./jobs.ts";

const db = createDb(config.DATABASE_URL, 3, config.DATABASE_AUTH_TOKEN);
await migrate(db);

Deno.cron("purge old done tasks", "0 3 * * *", async () => {
  const removed = await purgeOldDone(db, 30);
  console.log(JSON.stringify({ job: "purge", removed }));
});

const app = await createApp(db);
Deno.serve({ port: config.PORT }, app.fetch);
