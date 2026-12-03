// Muhammet Furkan Yılmaz - 2024502108
import { z } from "zod";

const configSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(8000),
  DATABASE_URL: z.string().min(1).default("file:./tasks.db"),
  DATABASE_AUTH_TOKEN: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(1).default("dev-secret"),
  APP_ENV: z.enum(["development", "test", "production"]).default("development"),
  ADMIN_EMAIL: z.email().optional(),
  UPLOAD_DIR: z.string().min(1).default("uploads"),
});

export type AppConfig = z.infer<typeof configSchema>;

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => issue.message).join("; ");
    throw new Error(`Invalid application configuration: ${details}`);
  }
  if (
    parsed.data.APP_ENV === "production" && parsed.data.JWT_SECRET === "dev-secret"
  ) {
    throw new Error(
      "Invalid application configuration: JWT_SECRET must be set in production",
    );
  }
  return parsed.data;
}

export const config = parseConfig(Deno.env.toObject());
