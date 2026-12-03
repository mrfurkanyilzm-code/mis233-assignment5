// Muhammet Furkan Yılmaz - 2024502108
import { assert, assertEquals } from "@std/assert";
import { createTask, freshApp, registerAndLogin } from "./helpers.ts";

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    throw new Error("Expected a JSON object");
  }
  return value as Record<string, unknown>;
}

async function taskId(response: Response): Promise<number> {
  const result = object(await response.json());
  assert(typeof result.id === "number");
  return result.id;
}

async function assertValidationError(response: Response): Promise<void> {
  assertEquals(response.status, 400);
  const result = object(await response.json());
  assertEquals(result.error, "validation failed");
  assert(Array.isArray(result.issues));
}

function authHeaders(token: string): HeadersInit {
  return { Authorization: `Bearer ${token}` };
}

Deno.test("POST /api/tasks creates a task with default status and priority", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com", "password123");
  const response = await createTask(app, token, { title: "Write tests" });
  const task = object(await response.json());

  assertEquals(response.status, 201);
  assertEquals(task.title, "Write tests");
  assertEquals(task.status, "todo");
  assertEquals(task.priority, "medium");
});

Deno.test("POST and PUT /api/tasks reject invalid task bodies", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com", "password123");
  const badCreate = await createTask(app, token, { title: "" });
  await assertValidationError(badCreate);

  const created = await createTask(app, token, { title: "Valid task" });
  const id = await taskId(created);
  const badUpdate = await app.request(`/api/tasks/${id}`, {
    method: "PUT",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ title: "x".repeat(101) }),
  });
  await assertValidationError(badUpdate);
});

Deno.test("GET, PUT, and DELETE operate on the authenticated user's task", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com", "password123");
  const created = await createTask(app, token, { title: "Original task" });
  const id = await taskId(created);

  const getResponse = await app.request(`/api/tasks/${id}`, {
    headers: authHeaders(token),
  });
  assertEquals(getResponse.status, 200);
  assertEquals(object(await getResponse.json()).title, "Original task");

  const updateResponse = await app.request(`/api/tasks/${id}`, {
    method: "PUT",
    headers: { ...authHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Updated task",
      status: "done",
      priority: "high",
    }),
  });
  assertEquals(updateResponse.status, 200);
  const updated = object(await updateResponse.json());
  assertEquals(updated.title, "Updated task");
  assertEquals(updated.status, "done");
  assertEquals(updated.priority, "high");

  const deleteResponse = await app.request(`/api/tasks/${id}`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
  assertEquals(deleteResponse.status, 200);
  assertEquals(await deleteResponse.json(), { ok: true });

  const missingResponse = await app.request(`/api/tasks/${id}`, {
    headers: authHeaders(token),
  });
  assertEquals(missingResponse.status, 404);
  assertEquals(await missingResponse.json(), { error: "not found" });

  const restoreResponse = await app.request(`/api/tasks/${id}/restore`, {
    method: "POST",
    headers: authHeaders(token),
  });
  assertEquals(restoreResponse.status, 200);
  assertEquals(object(await restoreResponse.json()).deletedAt, null);
});

Deno.test("users cannot read, update, delete, or list another user's tasks", async () => {
  await using app = await freshApp();
  const tokenA = await registerAndLogin(app, "a@example.com", "password123");
  const tokenB = await registerAndLogin(app, "b@example.com", "password123");
  const created = await createTask(app, tokenA, { title: "Private task" });
  const id = await taskId(created);

  const getResponse = await app.request(`/api/tasks/${id}`, {
    headers: authHeaders(tokenB),
  });
  assertEquals(getResponse.status, 404);
  assertEquals(await getResponse.json(), { error: "not found" });

  const updateResponse = await app.request(`/api/tasks/${id}`, {
    method: "PUT",
    headers: { ...authHeaders(tokenB), "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Attempted update" }),
  });
  assertEquals(updateResponse.status, 404);
  assertEquals(await updateResponse.json(), { error: "not found" });

  const deleteResponse = await app.request(`/api/tasks/${id}`, {
    method: "DELETE",
    headers: authHeaders(tokenB),
  });
  assertEquals(deleteResponse.status, 404);
  assertEquals(await deleteResponse.json(), { error: "not found" });

  const listResponse = await app.request("/api/tasks", {
    headers: authHeaders(tokenB),
  });
  assertEquals(listResponse.status, 200);
  const listed = object(await listResponse.json()).items;
  assert(Array.isArray(listed));
  assertEquals(listed.length, 1);
  assertEquals(object(listed[0]).title, "Welcome!");
});

Deno.test("GET /api/tasks paginates results and returns the total", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com", "password123");
  await createTask(app, token, { title: "Second" });
  await createTask(app, token, { title: "Third" });

  const response = await app.request("/api/tasks?page=2&limit=2", {
    headers: authHeaders(token),
  });
  const result = object(await response.json());
  assertEquals(response.status, 200);
  assertEquals(result.page, 2);
  assertEquals(result.limit, 2);
  assertEquals(result.total, 3);
  assert(Array.isArray(result.items));
  assertEquals(result.items.length, 1);
});

Deno.test("GET /api/tasks filters by status and returns the filtered total", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com", "password123");
  await createTask(app, token, { title: "Todo task" });
  await createTask(app, token, { title: "Done one", status: "done" });
  await createTask(app, token, { title: "Done two", status: "done" });

  const response = await app.request("/api/tasks?status=done", {
    headers: authHeaders(token),
  });
  const result = object(await response.json());
  assertEquals(response.status, 200);
  assertEquals(result.total, 2);
  assert(Array.isArray(result.items));
  assertEquals(result.items.length, 2);
  assertEquals(
    result.items.map((item: unknown) => object(item).status),
    ["done", "done"],
  );
});

Deno.test("GET /api/tasks rejects invalid query parameters", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com", "password123");

  for (const query of ["status=invalid", "limit=1000", "page=abc"]) {
    const response = await app.request(`/api/tasks?${query}`, {
      headers: authHeaders(token),
    });
    await assertValidationError(response);
  }
});

Deno.test("task routes reject invalid task ids", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "owner@example.com", "password123");
  const response = await app.request("/api/tasks/0", {
    headers: authHeaders(token),
  });

  assertEquals(response.status, 400);
  assertEquals(await response.json(), { error: "invalid task id" });
});

Deno.test("unknown routes return the unified not-found response", async () => {
  await using app = await freshApp();
  const response = await app.request("/unknown-route");

  assertEquals(response.status, 404);
  const body = object(await response.json());
  assertEquals(body.error, "not found");
  assert(typeof body.requestId === "string");
});
