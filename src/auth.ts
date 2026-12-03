// Muhammet Furkan Yılmaz - 2024502108
import bcrypt from "bcryptjs";
import { jwtVerify, SignJWT } from "jose";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import type { MiddlewareHandler } from "hono";
import type { Db } from "./db.ts";
import { config } from "./config.ts";
import * as schema from "./schema.ts";
import { users } from "./schema.ts";

export type UserRole = "user" | "admin";
export type Env = {
  Variables: { userId: number; role: UserRole; requestId: string };
};

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

const jwtSecret = new TextEncoder().encode(config.JWT_SECRET);

export async function signToken(userId: number, expiresIn = "1h"): Promise<string> {
  return await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(jwtSecret);
}

export async function verifyToken(token: string): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, jwtSecret, { algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || !/^[1-9]\d*$/.test(payload.sub)) {
      return null;
    }
    const userId = Number(payload.sub);
    return Number.isSafeInteger(userId) ? userId : null;
  } catch {
    return null;
  }
}

export function requireAuth(db: Db): MiddlewareHandler<Env> {
  return async (c, next) => {
    const authorization = c.req.header("Authorization");
    const match = authorization?.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      return c.json({ error: "unauthorized" }, 401);
    }

    const userId = await verifyToken(match[1]);
    if (userId === null) {
      return c.json({ error: "unauthorized" }, 401);
    }

    const [user] = await db.pool.use((client) =>
      drizzle(client, { schema }).select({
        id: users.id,
        role: users.role,
      }).from(users).where(eq(users.id, userId)).limit(1)
    );
    if (!user) {
      return c.json({ error: "unauthorized" }, 401);
    }

    c.set("userId", userId);
    c.set("role", user.role);
    await next();
  };
}

export function requireRole(...roles: UserRole[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    const role = c.get("role");
    if (!role) {
      return c.json({ error: "unauthenticated" }, 401);
    }
    if (!roles.includes(role)) {
      return c.json({ error: "forbidden" }, 403);
    }
    await next();
  };
}

// TODO R3: write a Hono middleware factory `requireAuth(db)` that reads "Authorization: Bearer <token>",
// answers 401 when it is missing or unknown (use userIdFromToken), and otherwise stores the
// user id with c.set("userId", id) so that the routes can use it.
