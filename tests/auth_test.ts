// Muhammet Furkan Yılmaz - 2024502108
import { assert, assertEquals } from "@std/assert";
import { freshApp } from "./helpers.ts";

Deno.test("POST /auth/register creates a user without leaking the password hash", async () => {
  await using app = await freshApp();
  const res = await app.request("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "person@example.com", password: "password123" }),
  });

  assertEquals(res.status, 201);
  assertEquals(await res.json(), { id: 1, email: "person@example.com" });
});

Deno.test("POST /auth/register rejects a duplicate email", async () => {
  await using app = await freshApp();
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "person@example.com", password: "password123" }),
  };
  await app.request("/auth/register", options);
  const res = await app.request("/auth/register", options);

  assertEquals(res.status, 409);
  assertEquals(await res.json(), { error: "email already exists" });
});

Deno.test("POST /auth/register rejects an invalid body", async () => {
  await using app = await freshApp();
  const res = await app.request("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "not-an-email", password: "short" }),
  });

  assertEquals(res.status, 400);
  const body = await res.json();
  assertEquals(body.error, "validation failed");
  assertEquals(Array.isArray(body.issues), true);
});

Deno.test("POST /auth/login returns a token for valid credentials", async () => {
  await using app = await freshApp();
  const credentials = { email: "person@example.com", password: "password123" };
  await app.request("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
  });
  const res = await app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
  });
  const body: unknown = await res.json();

  assertEquals(res.status, 200);
  assert(
    body !== null && typeof body === "object" && "token" in body &&
      typeof body.token === "string" && body.token.length > 0,
  );
});

Deno.test("POST /auth/login rejects a wrong password", async () => {
  await using app = await freshApp();
  await app.request("/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "person@example.com", password: "password123" }),
  });
  const res = await app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "person@example.com", password: "wrong-password" }),
  });

  assertEquals(res.status, 401);
  assertEquals(await res.json(), { error: "invalid email or password" });
});

Deno.test("POST /auth/login rejects an unknown email with the same error", async () => {
  await using app = await freshApp();
  const res = await app.request("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "unknown@example.com", password: "password123" }),
  });

  assertEquals(res.status, 401);
  assertEquals(await res.json(), { error: "invalid email or password" });
});

Deno.test("API paths reject requests without a bearer token", async () => {
  await using app = await freshApp();
  const res = await app.request("/api/tasks");

  assertEquals(res.status, 401);
  assertEquals(await res.json(), { error: "unauthorized" });
});

Deno.test("API paths reject an invalid bearer token", async () => {
  await using app = await freshApp();
  const res = await app.request("/api/tasks", {
    headers: { Authorization: "Bearer not-a-valid-token" },
  });

  assertEquals(res.status, 401);
  assertEquals(await res.json(), { error: "unauthorized" });
});
