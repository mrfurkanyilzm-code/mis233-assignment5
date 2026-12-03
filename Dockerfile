FROM denoland/deno:2.9.8

WORKDIR /app

COPY deno.json deno.lock* ./
COPY src ./src
COPY drizzle ./drizzle

RUN deno cache --unstable-kv --unstable-cron src/main.ts
RUN mkdir -p /data /app/uploads && chown -R deno:deno /data /app/uploads

USER deno

ENV DATABASE_URL=file:/data/tasks.db
ENV PORT=8000

EXPOSE 8000

CMD ["run", "--unstable-kv", "--unstable-cron", "--allow-net", "--allow-env", "--allow-read", "--allow-write", "--allow-ffi", "--allow-sys", "src/main.ts"]
