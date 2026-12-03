// Muhammet Furkan Yılmaz - 2024502108
import { assertEquals } from "@std/assert";
import { freshApp } from "./helpers.ts";

Deno.test("GET /health answers 200 and { ok: true }", async () => {
  await using app = await freshApp();
  const res = await app.request("/health");
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true });
});
