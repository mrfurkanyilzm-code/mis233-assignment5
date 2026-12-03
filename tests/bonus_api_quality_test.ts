// Muhammet Furkan Yılmaz - 2024502108
import { assert, assertEquals, assertThrows } from "@std/assert";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import { drizzle } from "drizzle-orm/libsql";
import { parseConfig } from "../src/config.ts";
import { signToken, verifyToken } from "../src/auth.ts";
import * as schema from "../src/schema.ts";
import { users } from "../src/schema.ts";
import { freshApp, registerAndLogin } from "./helpers.ts";

Deno.test("JWT tampering, wrong secrets, and expiration are rejected", async () => {
  await using app = await freshApp();
  const token = await registerAndLogin(app, "jwt@example.com", "password123");
  const [header, payload] = token.split(".");
  const tampered = `${header}.${payload}.invalid-signature`;
  const wrongSecret = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("1")
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode("a-different-secret"));
  const expired = await signToken(1, "-1s");

  for (const invalidToken of [tampered, wrongSecret, expired]) {
    assertEquals(await verifyToken(invalidToken), null);
    const response = await app.request("/api/tasks", {
      headers: { Authorization: `Bearer ${invalidToken}` },
    });
    assertEquals(response.status, 401);
    assertEquals(await response.json(), { error: "unauthorized" });
  }
});

Deno.test("admin users route requires an admin role", async () => {
  await using app = await freshApp();
  const unauthenticated = await app.request("/api/admin/users");
  assertEquals(unauthenticated.status, 401);

  const userToken = await registerAndLogin(app, "normal@example.com", "password123");
  const forbidden = await app.request("/api/admin/users", {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assertEquals(forbidden.status, 403);
  assertEquals(await forbidden.json(), { error: "forbidden" });

  await app.testDb.pool.use((client) =>
    drizzle(client, { schema }).update(users).set({ role: "admin" }).where(
      eq(users.email, "normal@example.com"),
    )
  );
  const permitted = await app.request("/api/admin/users", {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  assertEquals(permitted.status, 200);
  const body: unknown = await permitted.json();
  assert(Array.isArray(body));
  assertEquals(body.length, 1);
  assertEquals(body[0].role, "admin");
  assertEquals("passwordHash" in body[0], false);
});

Deno.test("request IDs are returned in headers and not-found bodies", async () => {
  await using app = await freshApp();
  const notFound = await app.request("/no-such-route");
  const requestId = notFound.headers.get("x-request-id");
  const body: unknown = await notFound.json();

  assertEquals(notFound.status, 404);
  assert(requestId !== null && requestId.length > 0);
  assert(
    body !== null && typeof body === "object" && "requestId" in body && "error" in body,
  );
  assertEquals(body.requestId, requestId);
  assertEquals(body.error, "not found");
});

Deno.test("health, readiness, and configuration validation work", async () => {
  await using app = await freshApp();
  const health = await app.request("/healthz");
  assertEquals(health.status, 200);
  assertEquals(await health.json(), { ok: true });

  const readiness = await app.request("/readyz");
  assertEquals(readiness.status, 200);
  assertEquals(await readiness.json(), { ready: true });

  assertEquals(parseConfig({}).PORT, 8000);
  assertEquals(parseConfig({}).DATABASE_URL, "file:./tasks.db");
  assertEquals(
    parseConfig({ DATABASE_AUTH_TOKEN: "test-auth-token" }).DATABASE_AUTH_TOKEN,
    "test-auth-token",
  );
  assertThrows(
    () => parseConfig({ PORT: "not-a-number" }),
    Error,
    "Invalid application configuration",
  );
  assertThrows(
    () => parseConfig({ APP_ENV: "staging" }),
    Error,
    "Invalid application configuration",
  );
  assertThrows(
    () => parseConfig({ APP_ENV: "production", JWT_SECRET: "dev-secret" }),
    Error,
    "JWT_SECRET must be set in production",
  );
});

Deno.test("sixth failed-window login attempt is rate limited", async () => {
  await using app = await freshApp();
  const email = "ratelimit@example.com";
  const password = "password123";
  const headers = { "Content-Type": "application/json" };
  await app.request("/auth/register", {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password }),
  });

  for (let attempt = 0; attempt < 5; attempt++) {
    const failedLogin = await app.request("/auth/login", {
      method: "POST",
      headers,
      body: JSON.stringify({ email, password: "wrong-password" }),
    });
    assertEquals(failedLogin.status, 401);
  }

  const limited = await app.request("/auth/login", {
    method: "POST",
    headers,
    body: JSON.stringify({ email, password }),
  });
  assertEquals(limited.status, 429);
  assertEquals(await limited.json(), { error: "too many login attempts" });
  assert(Number(limited.headers.get("Retry-After")) > 0);
});
