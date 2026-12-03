// Muhammet Furkan Yılmaz - 2024502108
import { createApp } from "../src/app.ts";
import { createDb, migrate } from "../src/db.ts";
import type { Db } from "../src/db.ts";

export type TestApp = ReturnType<typeof createApp> & { testDb: Db };
export type TaskInput = {
  title: string;
  status?: "todo" | "in-progress" | "done";
  priority?: "low" | "medium" | "high";
};

/**
 * Every test gets a fresh, empty database in its own temporary file.
 * (An in-memory database loses its tables after a transaction with libSQL,
 * so a temporary file is the safe choice.)
 */
export async function freshApp() {
  const file = await Deno.makeTempFile({ suffix: ".db" });
  const db = createDb(`file:${file}`);
  await migrate(db);
  return Object.assign(createApp(db), { testDb: db });
}

export async function registerAndLogin(
  app: TestApp,
  email: string,
  password: string,
): Promise<string> {
  const headers = { "Content-Type": "application/json" };
  const body = JSON.stringify({ email, password });
  const registration = await app.request("/auth/register", {
    method: "POST",
    headers,
    body,
  });
  if (registration.status !== 201) {
    throw new Error(`Registration failed with status ${registration.status}`);
  }

  const login = await app.request("/auth/login", { method: "POST", headers, body });
  if (login.status !== 200) {
    throw new Error(`Login failed with status ${login.status}`);
  }

  const result: unknown = await login.json();
  if (
    result === null || typeof result !== "object" || !("token" in result) ||
    typeof result.token !== "string"
  ) {
    throw new Error("Login response did not contain a token");
  }
  return result.token;
}

export async function createTask(
  app: TestApp,
  token: string,
  data: TaskInput,
): Promise<Response> {
  return await app.request("/api/tasks", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
}
