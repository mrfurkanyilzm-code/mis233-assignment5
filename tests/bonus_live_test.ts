// Muhammet Furkan Yılmaz - 2024502108
import { assert, assertEquals } from "@std/assert";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { purgeOldDone } from "../src/jobs.ts";
import * as schema from "../src/schema.ts";
import { tasks } from "../src/schema.ts";
import { createTask, freshApp, registerAndLogin, temporaryDirectory } from "./helpers.ts";

function authHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    throw new Error("Expected an object");
  }
  return value as Record<string, unknown>;
}

async function idFromResponse(response: Response): Promise<number> {
  const body = object(await response.json());
  assert(typeof body.id === "number");
  return body.id;
}

Deno.test("OpenAPI JSON and Swagger UI are served", async () => {
  await using app = await freshApp();
  const specResponse = await app.request("/openapi.json");
  assertEquals(specResponse.status, 200);
  const spec: unknown = await specResponse.json();
  const root = object(spec);
  assert(root.paths !== null && typeof root.paths === "object");
  assert("/api/tasks" in root.paths);
  assert(root.components !== null && typeof root.components === "object");
  const components = object(root.components);
  const schemes = object(components.securitySchemes);
  assertEquals(object(schemes.Bearer).scheme, "bearer");

  const docs = await app.request("/docs");
  assertEquals(docs.status, 200);
  assert((await docs.text()).includes("/openapi.json"));
});

Deno.test("attachment upload validates ownership, size, type, and downloads bytes", async () => {
  await using tempUpload = await temporaryDirectory();
  await using app = await freshApp(tempUpload.path);
  const ownerToken = await registerAndLogin(app, "file-owner@example.com", "password123");
  const otherToken = await registerAndLogin(app, "file-other@example.com", "password123");
  const taskResponse = await createTask(app, ownerToken, { title: "Image task" });
  const id = await idFromResponse(taskResponse);

  const missing = await app.request(`/api/tasks/${id}/attachment`, {
    method: "POST",
    headers: authHeaders(ownerToken),
    body: new FormData(),
  });
  assertEquals(missing.status, 400);
  assertEquals(await missing.json(), { error: "file required" });

  const tooLargeForm = new FormData();
  tooLargeForm.set(
    "file",
    new File([new Uint8Array(1_000_001)], "large.png", {
      type: "image/png",
    }),
  );
  const tooLarge = await app.request(`/api/tasks/${id}/attachment`, {
    method: "POST",
    headers: authHeaders(ownerToken),
    body: tooLargeForm,
  });
  assertEquals(tooLarge.status, 413);
  assertEquals(await tooLarge.json(), { error: "too large" });

  const wrongTypeForm = new FormData();
  wrongTypeForm.set(
    "file",
    new File(["text"], "not-an-image.txt", {
      type: "text/plain",
    }),
  );
  const wrongType = await app.request(`/api/tasks/${id}/attachment`, {
    method: "POST",
    headers: authHeaders(ownerToken),
    body: wrongTypeForm,
  });
  assertEquals(wrongType.status, 415);
  assertEquals(await wrongType.json(), { error: "type not allowed" });

  const foreignForm = new FormData();
  foreignForm.set(
    "file",
    new File([new Uint8Array([1, 2, 3])], "private.png", {
      type: "image/png",
    }),
  );
  const foreign = await app.request(`/api/tasks/${id}/attachment`, {
    method: "POST",
    headers: authHeaders(otherToken),
    body: foreignForm,
  });
  assertEquals(foreign.status, 404);
  assertEquals(await foreign.json(), { error: "not found" });

  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const validForm = new FormData();
  validForm.set("file", new File([bytes], "client-filename.png", { type: "image/png" }));
  const uploaded = await app.request(`/api/tasks/${id}/attachment`, {
    method: "POST",
    headers: authHeaders(ownerToken),
    body: validForm,
  });
  assertEquals(uploaded.status, 200);
  const uploadedTask = object(await uploaded.json());
  assert(typeof uploadedTask.attachment === "string");
  assert(!uploadedTask.attachment.includes("client-filename"));

  const download = await app.request(`/api/tasks/${id}/attachment`, {
    headers: authHeaders(ownerToken),
  });
  assertEquals(download.status, 200);
  assertEquals(download.headers.get("content-type"), "image/png");
  assertEquals(new Uint8Array(await download.arrayBuffer()), bytes);

  const foreignDownload = await app.request(`/api/tasks/${id}/attachment`, {
    headers: authHeaders(otherToken),
  });
  assertEquals(foreignDownload.status, 404);
  assertEquals(await foreignDownload.json(), { error: "not found" });
});

Deno.test("WebSocket endpoint rejects missing and invalid tokens", async () => {
  await using app = await freshApp();
  const missing = await app.request("/ws");
  assertEquals(missing.status, 401);
  assertEquals(await missing.json(), { error: "unauthorized" });

  const invalid = await app.request("/ws?token=invalid-token");
  assertEquals(invalid.status, 401);
  assertEquals(await invalid.json(), { error: "unauthorized" });
});

Deno.test("purgeOldDone removes only old done tasks and is idempotent", async () => {
  await using app = await freshApp();
  await registerAndLogin(app, "purge@example.com", "password123");
  const old = Math.floor(Date.now() / 1000) - 31 * 24 * 60 * 60;
  const recent = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
  await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).insert(tasks).values([
      { userId: 1, title: "Old done", status: "done", createdAt: old },
      { userId: 1, title: "Recent done", status: "done", createdAt: recent },
      { userId: 1, title: "Old todo", status: "todo", createdAt: old },
    ])
  );

  assertEquals(await purgeOldDone(app.testDb, 30), 1);
  assertEquals(await purgeOldDone(app.testDb, 30), 0);
  const remaining = await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).select().from(tasks).where(eq(tasks.userId, 1))
  );
  assertEquals(remaining.map((task) => task.title).sort(), [
    "Old todo",
    "Recent done",
    "Welcome!",
  ]);
});

Deno.test("task detail caching respects user ownership and invalidates on update", async () => {
  await using app = await freshApp();
  const tokenA = await registerAndLogin(app, "cache-a@example.com", "password123");
  const tokenB = await registerAndLogin(app, "cache-b@example.com", "password123");
  const created = await createTask(app, tokenA, { title: "Cached original" });
  const taskId = await idFromResponse(created);

  const first = await app.request(`/api/tasks/${taskId}`, {
    headers: authHeaders(tokenA),
  });
  assertEquals(object(await first.json()).title, "Cached original");

  await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).update(tasks).set({ title: "Changed in database" }).where(
      eq(tasks.id, taskId),
    )
  );
  const cached = await app.request(`/api/tasks/${taskId}`, {
    headers: authHeaders(tokenA),
  });
  assertEquals(object(await cached.json()).title, "Cached original");

  const updated = await app.request(`/api/tasks/${taskId}`, {
    method: "PUT",
    headers: { ...authHeaders(tokenA), "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Updated through API" }),
  });
  assertEquals(updated.status, 200);
  const fresh = await app.request(`/api/tasks/${taskId}`, {
    headers: authHeaders(tokenA),
  });
  assertEquals(object(await fresh.json()).title, "Updated through API");

  const foreign = await app.request(`/api/tasks/${taskId}`, {
    headers: authHeaders(tokenB),
  });
  assertEquals(foreign.status, 404);
  assertEquals(await foreign.json(), { error: "not found" });
});
