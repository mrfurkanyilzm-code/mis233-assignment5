// Muhammet Furkan Yılmaz - 2024502108
import { createApp } from "./app.ts";
import { createDb, migrate } from "./db.ts";
import { config } from "./config.ts";

const db = createDb(config.DATABASE_URL);
await migrate(db);

Deno.serve({ port: config.PORT }, createApp(db).fetch);
