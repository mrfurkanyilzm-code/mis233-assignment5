// Muhammet Furkan Yılmaz - 2024502108
import { Hono } from "hono";
import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db.ts";
import { checkPassword, createSession, hashPassword, requireAuth } from "./auth.ts";
import type { Env } from "./auth.ts";
import { tasks, users } from "./schema.ts";

/** Build the whole application around a database, so tests can give it their own. */
export function createApp(db: Db) {
  const app = new Hono<Env>();

  app.use("/api/*", requireAuth(db));

  // Worked example: a health check.
  app.get("/health", (c) => c.json({ ok: true }));

  const credentialsSchema = z.object({
    email: z.email(),
    password: z.string().min(8),
  });

  const TaskBody = z.object({
    title: z.string().min(1).max(100),
    status: z.enum(["todo", "in-progress", "done"]).default("todo"),
    priority: z.enum(["low", "medium", "high"]).default("medium"),
  });

  const TaskQuery = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(["todo", "in-progress", "done"]).optional(),
  });

  app.post("/auth/register", async (c) => {
    const parsed = credentialsSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const [existingUser] = await db.db.select({ id: users.id }).from(users).where(
      eq(users.email, parsed.data.email),
    ).limit(1);
    if (existingUser) {
      return c.json({ error: "email already exists" }, 409);
    }

    const [user] = await db.db.insert(users).values({
      email: parsed.data.email,
      passwordHash: await hashPassword(parsed.data.password),
    }).returning({ id: users.id, email: users.email });

    return c.json(user, 201);
  });

  app.post("/auth/login", async (c) => {
    const parsed = credentialsSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const [user] = await db.db.select().from(users).where(
      eq(users.email, parsed.data.email),
    ).limit(1);
    if (!user || !await checkPassword(parsed.data.password, user.passwordHash)) {
      return c.json({ error: "invalid email or password" }, 401);
    }

    return c.json({ token: await createSession(db, user.id) });
  });

  app.get("/api/tasks", async (c) => {
    const parsed = TaskQuery.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const userId = c.get("userId");
    const condition = and(
      eq(tasks.userId, userId),
      parsed.data.status ? eq(tasks.status, parsed.data.status) : undefined,
    );
    const [totalResult] = await db.db.select({ total: count() }).from(tasks).where(
      condition,
    );
    const items = await db.db.select().from(tasks).where(condition).orderBy(asc(tasks.id))
      .limit(parsed.data.limit)
      .offset((parsed.data.page - 1) * parsed.data.limit);

    return c.json({
      items,
      page: parsed.data.page,
      limit: parsed.data.limit,
      total: totalResult.total,
    });
  });

  app.post("/api/tasks", async (c) => {
    const parsed = TaskBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const [task] = await db.db.insert(tasks).values({
      ...parsed.data,
      userId: c.get("userId"),
    }).returning();
    return c.json(task, 201);
  });

  app.get("/api/tasks/:id", async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json({ error: "invalid task id" }, 400);
    }

    const [task] = await db.db.select().from(tasks).where(
      and(eq(tasks.id, parsedId.data), eq(tasks.userId, c.get("userId"))),
    ).limit(1);
    if (!task) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json(task);
  });

  app.put("/api/tasks/:id", async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json({ error: "invalid task id" }, 400);
    }

    const parsed = TaskBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const [task] = await db.db.update(tasks).set(parsed.data).where(
      and(eq(tasks.id, parsedId.data), eq(tasks.userId, c.get("userId"))),
    ).returning();
    if (!task) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json(task);
  });

  app.delete("/api/tasks/:id", async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json({ error: "invalid task id" }, 400);
    }

    const [task] = await db.db.delete(tasks).where(
      and(eq(tasks.id, parsedId.data), eq(tasks.userId, c.get("userId"))),
    ).returning();
    if (!task) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json({ ok: true });
  });

  app.notFound((c) => c.json({ error: "not found" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });
  return app;
}
