// Muhammet Furkan Yılmaz - 2024502108
import { Hono } from "hono";
import { and, asc, count, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { drizzle } from "drizzle-orm/libsql";
import type { Db } from "./db.ts";
import {
  checkPassword,
  hashPassword,
  requireAuth,
  requireRole,
  signToken,
} from "./auth.ts";
import type { Env } from "./auth.ts";
import { tasks, users } from "./schema.ts";
import * as schema from "./schema.ts";
import { config } from "./config.ts";

/** Build the whole application around a database, so tests can give it their own. */
export function createApp(db: Db) {
  const app = new Hono<Env>();
  const loginFailures = new Map<string, { n: number; reset: number }>();

  app.use("*", async (c, next) => {
    const requestId = crypto.randomUUID();
    const started = performance.now();
    c.set("requestId", requestId);
    await next();
    c.header("x-request-id", requestId);
    console.log(JSON.stringify({
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Math.round((performance.now() - started) * 100) / 100,
    }));
  });

  app.use("/api/*", requireAuth(db));

  // Worked example: a health check.
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/readyz", async (c) => {
    try {
      await db.pool.use((client) => client.execute("SELECT 1"));
      return c.json({ ready: true });
    } catch {
      return c.json({ ready: false }, 503);
    }
  });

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

    const email = parsed.data.email.trim().toLowerCase();
    const [existingUser] = await db.pool.use((client) =>
      drizzle(client, { schema }).select({ id: users.id }).from(users).where(
        eq(users.email, email),
      ).limit(1)
    );
    if (existingUser) {
      return c.json({ error: "email already exists" }, 409);
    }

    const user = await db.pool.use((client) =>
      drizzle(client, { schema }).transaction(async (tx) => {
        const [registeredUser] = await tx.insert(users).values({
          email,
          passwordHash: await hashPassword(parsed.data.password),
          role: config.ADMIN_EMAIL?.trim().toLowerCase() === email ? "admin" : "user",
        }).returning({ id: users.id, email: users.email });
        await tx.insert(tasks).values({
          userId: registeredUser.id,
          title: "Welcome!",
        });
        return registeredUser;
      })
    );

    return c.json(user, 201);
  });

  app.post("/auth/login", async (c) => {
    const parsed = credentialsSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const email = parsed.data.email.trim().toLowerCase();
    const now = Date.now();
    let failure = loginFailures.get(email);
    if (failure && now >= failure.reset) {
      loginFailures.delete(email);
      failure = undefined;
    }
    if (failure && failure.n >= 5) {
      const retryAfter = Math.max(1, Math.ceil((failure.reset - now) / 1000));
      c.header("Retry-After", String(retryAfter));
      return c.json({ error: "too many login attempts" }, 429);
    }

    const [user] = await db.pool.use((client) =>
      drizzle(client, { schema }).select().from(users).where(
        eq(users.email, email),
      ).limit(1)
    );
    if (!user || !await checkPassword(parsed.data.password, user.passwordHash)) {
      if (failure) {
        failure.n++;
      } else {
        failure = { n: 1, reset: now + 60_000 };
      }
      loginFailures.set(email, failure);
      return c.json({ error: "invalid email or password" }, 401);
    }

    loginFailures.delete(email);
    return c.json({ token: await signToken(user.id) });
  });

  app.get("/api/admin/users", requireRole("admin"), async (c) => {
    const userList = await db.pool.use((client) =>
      drizzle(client, { schema }).select({
        id: users.id,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
      }).from(users)
    );
    return c.json(userList);
  });

  app.get("/api/tasks", async (c) => {
    const parsed = TaskQuery.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const userId = c.get("userId");
    const condition = and(
      eq(tasks.userId, userId),
      isNull(tasks.deletedAt),
      parsed.data.status ? eq(tasks.status, parsed.data.status) : undefined,
    );
    const [totalResult, items] = await db.pool.use(async (client) => {
      const database = drizzle(client, { schema });
      const [total] = await database.select({ total: count() }).from(tasks).where(
        condition,
      );
      const resultItems = await database.select().from(tasks).where(condition)
        .orderBy(asc(tasks.id))
        .limit(parsed.data.limit)
        .offset((parsed.data.page - 1) * parsed.data.limit);
      return [total, resultItems] as const;
    });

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

    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).insert(tasks).values({
        ...parsed.data,
        userId: c.get("userId"),
      }).returning()
    );
    return c.json(task, 201);
  });

  app.get("/api/tasks/:id", async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json({ error: "invalid task id" }, 400);
    }

    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).select().from(tasks).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, c.get("userId")),
          isNull(tasks.deletedAt),
        ),
      ).limit(1)
    );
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

    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).update(tasks).set(parsed.data).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, c.get("userId")),
          isNull(tasks.deletedAt),
        ),
      ).returning()
    );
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

    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).update(tasks).set({
        deletedAt: new Date().toISOString(),
      }).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, c.get("userId")),
          isNull(tasks.deletedAt),
        ),
      ).returning()
    );
    if (!task) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json({ ok: true });
  });

  app.post("/api/tasks/:id/restore", async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) {
      return c.json({ error: "invalid task id" }, 400);
    }

    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).update(tasks).set({ deletedAt: null }).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, c.get("userId")),
          isNotNull(tasks.deletedAt),
        ),
      ).returning()
    );
    if (!task) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json(task);
  });

  app.get("/api/me/summary", async (c) => {
    const grouped = await db.pool.use((client) =>
      drizzle(client, { schema }).select({
        status: tasks.status,
        total: count(),
      }).from(tasks).where(
        and(eq(tasks.userId, c.get("userId")), isNull(tasks.deletedAt)),
      ).groupBy(tasks.status)
    );

    const summary: Record<"todo" | "in-progress" | "done" | "total", number> = {
      todo: 0,
      "in-progress": 0,
      done: 0,
      total: 0,
    };
    for (const row of grouped) {
      summary[row.status] = row.total;
      summary.total += row.total;
    }
    return c.json(summary);
  });

  app.notFound((c) => c.json({ error: "not found", requestId: c.get("requestId") }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal error", requestId: c.get("requestId") }, 500);
  });
  return app;
}
