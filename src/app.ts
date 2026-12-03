// Muhammet Furkan Yılmaz - 2024502108
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, asc, count, eq, isNotNull, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import type { Db } from "./db.ts";
import {
  checkPassword,
  hashPassword,
  requireAuth,
  requireRole,
  signToken,
  verifyToken,
} from "./auth.ts";
import type { Env } from "./auth.ts";
import { tasks, users } from "./schema.ts";
import * as schema from "./schema.ts";
import { config } from "./config.ts";

type Task = typeof tasks.$inferSelect;
type App = OpenAPIHono<Env> & {
  close: () => Promise<void>;
  [Symbol.asyncDispose]: () => Promise<void>;
};

const ErrorResponse = z.object({ error: z.string() });
const TaskResponse = z.object({
  id: z.number(),
  userId: z.number(),
  title: z.string(),
  status: z.enum(["todo", "in-progress", "done"]),
  priority: z.enum(["low", "medium", "high"]),
  createdAt: z.number(),
  deletedAt: z.string().nullable(),
  attachment: z.string().nullable(),
});
const CredentialsSchema = z.object({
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
const TaskParams = z.object({
  id: z.string().openapi({ param: { name: "id", in: "path" } }),
});
const UploadFile = z.custom<File>(() => true, {
  message: "Expected uploaded file",
}).openapi({ type: "string", format: "binary" }).optional();
function jsonResponse(description: string): {
  description: string;
  content: { "application/json": { schema: typeof ErrorResponse } };
};
function jsonResponse<T>(description: string, responseSchema: T): {
  description: string;
  content: { "application/json": { schema: T } };
};
function jsonResponse(description: string, responseSchema: unknown = ErrorResponse) {
  return { description, content: { "application/json": { schema: responseSchema } } };
}
const bearerSecurity = [{ Bearer: [] }];
const apiErrors = {
  400: jsonResponse("Invalid request"),
  401: jsonResponse("Authentication required"),
  404: jsonResponse("Resource not found"),
};
const taskBodyRequest = {
  body: { content: { "application/json": { schema: TaskBody } } },
};
const credentialsRequest = {
  body: { content: { "application/json": { schema: CredentialsSchema } } },
};
const taskPathRequest = { params: TaskParams };

const registerRoute = createRoute({
  method: "post",
  path: "/auth/register",
  request: credentialsRequest,
  responses: {
    201: jsonResponse("User registered", z.object({ id: z.number(), email: z.email() })),
    400: jsonResponse("Validation failed"),
    409: jsonResponse("Email already exists"),
  },
  tags: ["Authentication"],
});
const loginRoute = createRoute({
  method: "post",
  path: "/auth/login",
  request: credentialsRequest,
  responses: {
    200: jsonResponse("Signed in", z.object({ token: z.string() })),
    400: jsonResponse("Validation failed"),
    401: jsonResponse("Invalid credentials"),
    429: jsonResponse("Too many login attempts"),
  },
  tags: ["Authentication"],
});
const adminUsersRoute = createRoute({
  method: "get",
  path: "/api/admin/users",
  security: bearerSecurity,
  responses: {
    200: jsonResponse(
      "Users",
      z.array(z.object({
        id: z.number(),
        email: z.email(),
        role: z.enum(["user", "admin"]),
        createdAt: z.number(),
      })),
    ),
    401: jsonResponse("Authentication required"),
    403: jsonResponse("Admin role required"),
  },
  tags: ["Admin"],
});
const listTasksRoute = createRoute({
  method: "get",
  path: "/api/tasks",
  security: bearerSecurity,
  request: { query: TaskQuery },
  responses: {
    200: jsonResponse(
      "Task page",
      z.object({
        items: z.array(TaskResponse),
        page: z.number(),
        limit: z.number(),
        total: z.number(),
      }),
    ),
    400: jsonResponse("Invalid query"),
    401: jsonResponse("Authentication required"),
  },
  tags: ["Tasks"],
});
const createTaskRoute = createRoute({
  method: "post",
  path: "/api/tasks",
  security: bearerSecurity,
  request: taskBodyRequest,
  responses: {
    201: jsonResponse("Task created", TaskResponse),
    400: jsonResponse("Invalid task"),
    401: jsonResponse("Authentication required"),
  },
  tags: ["Tasks"],
});
const getTaskRoute = createRoute({
  method: "get",
  path: "/api/tasks/{id}",
  security: bearerSecurity,
  request: taskPathRequest,
  responses: {
    200: jsonResponse("Task", TaskResponse),
    ...apiErrors,
  },
  tags: ["Tasks"],
});
const updateTaskRoute = createRoute({
  method: "put",
  path: "/api/tasks/{id}",
  security: bearerSecurity,
  request: { ...taskPathRequest, ...taskBodyRequest },
  responses: {
    200: jsonResponse("Updated task", TaskResponse),
    400: jsonResponse("Invalid request"),
    401: jsonResponse("Authentication required"),
    404: jsonResponse("Task not found"),
  },
  tags: ["Tasks"],
});
const deleteTaskRoute = createRoute({
  method: "delete",
  path: "/api/tasks/{id}",
  security: bearerSecurity,
  request: taskPathRequest,
  responses: {
    200: jsonResponse("Task deleted", z.object({ ok: z.boolean() })),
    ...apiErrors,
  },
  tags: ["Tasks"],
});
const restoreTaskRoute = createRoute({
  method: "post",
  path: "/api/tasks/{id}/restore",
  security: bearerSecurity,
  request: taskPathRequest,
  responses: {
    200: jsonResponse("Task restored", TaskResponse),
    ...apiErrors,
  },
  tags: ["Tasks"],
});
const summaryRoute = createRoute({
  method: "get",
  path: "/api/me/summary",
  security: bearerSecurity,
  responses: {
    200: jsonResponse(
      "Task counts",
      z.object({
        todo: z.number(),
        "in-progress": z.number(),
        done: z.number(),
        total: z.number(),
      }),
    ),
    401: jsonResponse("Authentication required"),
  },
  tags: ["Tasks"],
});
const healthRoute = createRoute({
  method: "get",
  path: "/health",
  responses: { 200: jsonResponse("Healthy", z.object({ ok: z.boolean() })) },
  tags: ["Health"],
});
const healthzRoute = createRoute({
  method: "get",
  path: "/healthz",
  responses: { 200: jsonResponse("Healthy", z.object({ ok: z.boolean() })) },
  tags: ["Health"],
});
const readyRoute = createRoute({
  method: "get",
  path: "/readyz",
  responses: {
    200: jsonResponse("Ready", z.object({ ready: z.boolean() })),
    503: jsonResponse("Unavailable", z.object({ ready: z.boolean() })),
  },
  tags: ["Health"],
});

export async function createApp(
  db: Db,
  kv?: Deno.Kv,
  options: { uploadDir?: string } = {},
): Promise<App> {
  const ownsKv = kv === undefined;
  const kvStore = kv ?? await Deno.openKv();
  const uploadDir = options.uploadDir ?? config.UPLOAD_DIR;
  const app = new OpenAPIHono<Env>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation failed", issues: result.error.issues }, 400);
      }
    },
  }) as App;
  const loginFailures = new Map<string, { n: number; reset: number }>();
  const sockets = new Map<number, Set<WebSocket>>();

  app.openAPIRegistry.registerComponent("securitySchemes", "Bearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });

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

  app.get("/ws", async (c) => {
    const token = c.req.query("token") ?? "";
    const userId = await verifyToken(token);
    if (userId === null) {
      return c.json({ error: "unauthorized" }, 401);
    }

    const [user] = await db.pool.use((client) =>
      drizzle(client, { schema }).select({ id: users.id }).from(users).where(
        eq(users.id, userId),
      ).limit(1)
    );
    if (!user) {
      return c.json({ error: "unauthorized" }, 401);
    }

    const { response, socket } = Deno.upgradeWebSocket(c.req.raw);
    socket.onopen = () => {
      const userSockets = sockets.get(userId) ?? new Set<WebSocket>();
      userSockets.add(socket);
      sockets.set(userId, userSockets);
    };
    socket.onclose = () => {
      const userSockets = sockets.get(userId);
      userSockets?.delete(socket);
      if (userSockets?.size === 0) sockets.delete(userId);
    };
    return response;
  });

  app.use("/api/*", requireAuth(db));
  app.use("/api/admin/users", requireRole("admin"));

  function broadcast(userId: number, type: string, task: Task): void {
    const message = JSON.stringify({ type, task });
    for (const socket of sockets.get(userId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) socket.send(message);
    }
  }

  app.openapi(healthRoute, (c) => c.json({ ok: true }, 200));
  app.openapi(healthzRoute, (c) => c.json({ ok: true }, 200));
  app.openapi(readyRoute, async (c) => {
    try {
      await db.pool.use((client) => client.execute("SELECT 1"));
      return c.json({ ready: true }, 200);
    } catch {
      return c.json({ ready: false }, 503);
    }
  });

  app.openapi(registerRoute, async (c) => {
    const parsed = CredentialsSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }

    const email = parsed.data.email.trim().toLowerCase();
    const [existingUser] = await db.pool.use((client) =>
      drizzle(client, { schema }).select({ id: users.id }).from(users).where(
        eq(users.email, email),
      ).limit(1)
    );
    if (existingUser) return c.json({ error: "email already exists" }, 409);

    const user = await db.pool.use((client) =>
      drizzle(client, { schema }).transaction(async (tx) => {
        const [registeredUser] = await tx.insert(users).values({
          email,
          passwordHash: await hashPassword(parsed.data.password),
        }).returning({ id: users.id, email: users.email });
        await tx.insert(tasks).values({ userId: registeredUser.id, title: "Welcome!" });
        return registeredUser;
      })
    );
    return c.json(user, 201);
  });

  app.openapi(loginRoute, async (c) => {
    const parsed = CredentialsSchema.safeParse(await c.req.json().catch(() => undefined));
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
      c.header(
        "Retry-After",
        String(Math.max(1, Math.ceil((failure.reset - now) / 1000))),
      );
      return c.json({ error: "too many login attempts" }, 429);
    }
    const [user] = await db.pool.use((client) =>
      drizzle(client, { schema }).select().from(users).where(eq(users.email, email))
        .limit(1)
    );
    if (!user || !await checkPassword(parsed.data.password, user.passwordHash)) {
      loginFailures.set(
        email,
        failure ? { ...failure, n: failure.n + 1 } : {
          n: 1,
          reset: now + 60_000,
        },
      );
      return c.json({ error: "invalid email or password" }, 401);
    }
    loginFailures.delete(email);
    return c.json({ token: await signToken(user.id) }, 200);
  });

  app.openapi(adminUsersRoute, async (c) => {
    const userList = await db.pool.use((client) =>
      drizzle(client, { schema }).select({
        id: users.id,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
      }).from(users)
    );
    return c.json(userList, 200);
  });

  app.openapi(listTasksRoute, async (c) => {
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
      const page = await database.select().from(tasks).where(condition).orderBy(
        asc(tasks.id),
      )
        .limit(parsed.data.limit)
        .offset((parsed.data.page - 1) * parsed.data.limit);
      return [total, page] as const;
    });
    return c.json({
      items,
      page: parsed.data.page,
      limit: parsed.data.limit,
      total: totalResult.total,
    }, 200);
  });

  app.openapi(createTaskRoute, async (c) => {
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
    broadcast(c.get("userId"), "task.created", task);
    return c.json(task, 201);
  });

  app.openapi(getTaskRoute, async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid task id" }, 400);
    const userId = c.get("userId");
    const cached = await kvStore.get<Task>(["task", userId, parsedId.data]);
    if (cached.value) return c.json(cached.value, 200);
    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).select().from(tasks).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, userId),
          isNull(tasks.deletedAt),
        ),
      ).limit(1)
    );
    if (!task) return c.json({ error: "not found" }, 404);
    await kvStore.set(["task", userId, parsedId.data], task, { expireIn: 60_000 });
    return c.json(task, 200);
  });

  app.openapi(updateTaskRoute, async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid task id" }, 400);
    const parsed = TaskBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      return c.json({ error: "validation failed", issues: parsed.error.issues }, 400);
    }
    const userId = c.get("userId");
    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).update(tasks).set(parsed.data).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, userId),
          isNull(tasks.deletedAt),
        ),
      ).returning()
    );
    if (!task) return c.json({ error: "not found" }, 404);
    await kvStore.delete(["task", userId, parsedId.data]);
    broadcast(userId, "task.updated", task);
    return c.json(task, 200);
  });

  app.openapi(deleteTaskRoute, async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid task id" }, 400);
    const userId = c.get("userId");
    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).update(tasks).set({
        deletedAt: new Date().toISOString(),
      }).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, userId),
          isNull(tasks.deletedAt),
        ),
      ).returning()
    );
    if (!task) return c.json({ error: "not found" }, 404);
    await kvStore.delete(["task", userId, parsedId.data]);
    broadcast(userId, "task.deleted", task);
    return c.json({ ok: true }, 200);
  });

  app.openapi(restoreTaskRoute, async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid task id" }, 400);
    const userId = c.get("userId");
    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).update(tasks).set({ deletedAt: null }).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, userId),
          isNotNull(tasks.deletedAt),
        ),
      ).returning()
    );
    if (!task) return c.json({ error: "not found" }, 404);
    await kvStore.delete(["task", userId, parsedId.data]);
    broadcast(userId, "task.restored", task);
    return c.json(task, 200);
  });

  app.openapi(summaryRoute, async (c) => {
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
    return c.json(summary, 200);
  });

  const attachmentRouteResponses = {
    200: jsonResponse("Task with attachment", TaskResponse),
    400: jsonResponse("File required"),
    401: jsonResponse("Authentication required"),
    404: jsonResponse("Task not found"),
    413: jsonResponse("File too large"),
    415: jsonResponse("File type not allowed"),
  };
  const attachmentPath = { params: TaskParams };
  const uploadRoute = createRoute({
    method: "post",
    path: "/api/tasks/{id}/attachment",
    security: bearerSecurity,
    request: {
      ...attachmentPath,
      body: {
        content: {
          "multipart/form-data": { schema: z.object({ file: UploadFile }) },
        },
      },
    },
    responses: attachmentRouteResponses,
    tags: ["Attachments"],
  });
  app.openapi(uploadRoute, async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid task id" }, 400);
    const userId = c.get("userId");
    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).select().from(tasks).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, userId),
          isNull(tasks.deletedAt),
        ),
      ).limit(1)
    );
    if (!task) return c.json({ error: "not found" }, 404);
    const f = (await c.req.parseBody())["file"];
    if (!(f instanceof File)) return c.json({ error: "file required" }, 400);
    if (f.size > 1_000_000) return c.json({ error: "too large" }, 413);
    if (!["image/png", "image/jpeg"].includes(f.type)) {
      return c.json({ error: "type not allowed" }, 415);
    }
    await Deno.mkdir(uploadDir, { recursive: true });
    const ext = f.type === "image/png" ? "png" : "jpg";
    const filename = `${crypto.randomUUID()}.${ext}`;
    await Deno.writeFile(
      `${uploadDir}/${filename}`,
      new Uint8Array(await f.arrayBuffer()),
    );
    const [updated] = await db.pool.use((client) =>
      drizzle(client, { schema }).update(tasks).set({
        attachment: `${filename}|${f.type}`,
      }).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, userId),
          isNull(tasks.deletedAt),
        ),
      ).returning()
    );
    if (!updated) return c.json({ error: "not found" }, 404);
    await kvStore.delete(["task", userId, parsedId.data]);
    return c.json(updated, 200);
  });

  const downloadRoute = createRoute({
    method: "get",
    path: "/api/tasks/{id}/attachment",
    security: bearerSecurity,
    request: attachmentPath,
    responses: {
      200: {
        description: "Image bytes",
        content: {
          "image/png": {
            schema: z.string().openapi({ type: "string", format: "binary" }),
          },
          "image/jpeg": {
            schema: z.string().openapi({ type: "string", format: "binary" }),
          },
        },
      },
      400: jsonResponse("Invalid task id"),
      401: jsonResponse("Authentication required"),
      404: jsonResponse("Attachment not found"),
    },
    tags: ["Attachments"],
  });
  app.openapi(downloadRoute, async (c) => {
    const parsedId = z.coerce.number().int().positive().safeParse(c.req.param("id"));
    if (!parsedId.success) return c.json({ error: "invalid task id" }, 400);
    const [task] = await db.pool.use((client) =>
      drizzle(client, { schema }).select().from(tasks).where(
        and(
          eq(tasks.id, parsedId.data),
          eq(tasks.userId, c.get("userId")),
          isNull(tasks.deletedAt),
        ),
      ).limit(1)
    );
    if (!task?.attachment) return c.json({ error: "not found" }, 404);
    const [filename, mimeType] = task.attachment.split("|");
    if (mimeType !== "image/png" && mimeType !== "image/jpeg") {
      return c.json({ error: "not found" }, 404);
    }
    try {
      const bytes = await Deno.readFile(`${uploadDir}/${filename}`);
      return new Response(bytes, { headers: { "content-type": mimeType } });
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) {
        return c.json({ error: "not found" }, 404);
      }
      throw error;
    }
  });

  app.doc("/openapi.json", {
    openapi: "3.0.0",
    info: { title: "Tasks API", version: "1.0.0" },
  });
  app.get("/docs", (c) =>
    c.html(`<!doctype html>
<html><head><title>Tasks API Docs</title><link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist/swagger-ui.css"></head>
<body><div id="swagger-ui"></div><script src="https://unpkg.com/swagger-ui-dist/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({ url: "/openapi.json", dom_id: "#swagger-ui" });</script></body></html>`));
  app.notFound((c) =>
    c.json({
      error: "not found",
      requestId: c.get("requestId"),
    }, 404)
  );
  app.onError((err, c) => {
    console.error(err);
    return c.json({
      error: "internal error",
      requestId: c.get("requestId"),
    }, 500);
  });

  app.close = async () => {
    if (ownsKv) await kvStore.close();
  };
  app[Symbol.asyncDispose] = app.close;
  return app;
}
