# Tasks API — MIS 233 Assignment 5

**Student:** Muhammet Furkan Yılmaz — **Student ID:** 2024502108

## Quick Start & Commands

Requirements: Deno 2.9.8 or a compatible Deno 2 release.

Set `PORT`, `DATABASE_URL`, and `JWT_SECRET` in the shell or in `.env`, then run:

```sh
deno task dev
deno task test
deno task check
deno fmt --check
deno lint
```

`deno task start:prod` loads `.env.production`. Production requires a non-default
`JWT_SECRET`; set `DATABASE_URL` to a local `file:` URL or a Turso/libSQL URL, and set
`DATABASE_AUTH_TOKEN` for an authenticated remote database.

The optional, ungraded `ui/` client can be run in a second terminal:

```sh
deno task ui:install
deno task ui:dev
```

For a local API browser, visit `http://localhost:8000/docs`. The API listens on port 8000
by default.

## Design & Architecture (R8)

### Data model

- `users` stores a unique email, password hash, role (`user` or `admin`), and
  SQL-defaulted creation timestamp.
- `sessions` is retained in the schema from the initial session-auth implementation. The
  running API now authenticates with signed JWTs and does not create session rows.
- `tasks` belongs to a user and stores title, status, priority, creation timestamp,
  nullable `deleted_at` for soft deletion, and nullable attachment metadata. The
  `idx_tasks_user_status` composite index supports owner/status lookups.

Drizzle Kit migrations in `drizzle/` are applied during startup. Drizzle query builders
bind values as SQL parameters; user input is not concatenated into SQL. Task detail and
mutation queries always scope by both task ID and owner ID. A task owned by another user
returns `404`, not `403`, so the API does not reveal whether that task ID exists.

All API errors use JSON `{ "error": "..." }`; validation errors additionally include
`"issues": [...]`. The global not-found and internal-error handlers also include a request
ID.

The local libSQL setup uses a custom `Pool<Client>` with three clients by default. When
the pool is exhausted, acquisitions wait in FIFO order until a client is released.
File-backed SQLite connections use WAL mode and `busy_timeout=5000`. Pooling allows
multiple clients/readers, but SQLite still serializes writes; PostgreSQL pools commonly
serve concurrent transactions against a database designed for multi-writer workloads. For
Turso, each pooled client is created with the configured URL and optional auth token.

### Routes

| Method and path                           | Purpose                                                   |
| ----------------------------------------- | --------------------------------------------------------- |
| `GET /health`, `GET /healthz`             | Liveness probes                                           |
| `GET /readyz`                             | Runs `SELECT 1` and reports database readiness            |
| `POST /auth/register`, `POST /auth/login` | Register and obtain a JWT                                 |
| `GET /api/admin/users`                    | Admin-only user list without password hashes              |
| `GET /api/tasks`                          | Owner-scoped list, pagination, and optional status filter |
| `POST /api/tasks`                         | Create an owner-scoped task                               |
| `GET /api/tasks/:id`                      | Read an active task                                       |
| `PUT /api/tasks/:id`                      | Update an active task                                     |
| `DELETE /api/tasks/:id`                   | Soft-delete an active task                                |
| `POST /api/tasks/:id/restore`             | Restore a soft-deleted task                               |
| `GET /api/me/summary`                     | Counts active tasks by status and total                   |
| `POST /api/tasks/:id/attachment`          | Upload a PNG or JPEG up to 1 MB                           |
| `GET /api/tasks/:id/attachment`           | Download the owner's attachment bytes                     |
| `GET /ws?token=...`                       | Authenticated WebSocket task events                       |
| `GET /openapi.json`, `GET /docs`          | OpenAPI document and Swagger UI                           |

`POST /api/tasks` defaults to status `todo` and priority `medium`. List parameters include
`page` (default 1), `limit` (default 20, maximum 100), and optional `status`. The login
route rate-limits an email after five failed attempts in a 60-second window.

## API Reference & Real `curl` Examples (R8)

The responses below were captured by running the API against a fresh, temporary SQLite
database seeded with the demo users/tasks, then registering `readme.user@example.com`. IDs
and timestamps are from that run and will differ on another database. The login JWT is
intentionally redacted; the actual bearer token was used for the authenticated calls.

Set the example base URL and obtain a token for the seeded demo admin:

```sh
BASE=http://127.0.0.1:8099
TOKEN=$(curl -sS -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"admin1234"}' | jq -r '.token')
```

The actual login response has the following shape:

```json
{ "token": "<redacted JWT>" }
```

### Liveness, readiness, and authentication

```sh
curl -sS http://127.0.0.1:8099/health
```

```json
{ "ok": true }
```

```sh
curl -sS http://127.0.0.1:8099/healthz
```

```json
{ "ok": true }
```

```sh
curl -sS http://127.0.0.1:8099/readyz
```

```json
{ "ready": true }
```

```sh
curl -sS -X POST http://127.0.0.1:8099/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"readme.user@example.com","password":"password123"}'
```

```json
{ "id": 3, "email": "readme.user@example.com" }
```

```sh
curl -sS -X POST http://127.0.0.1:8099/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"admin1234"}'
```

```json
{ "token": "<redacted JWT>" }
```

This response was HTTP `200`. The admin credentials above are demo-only seed credentials.
Do not use them in a production deployment.

### Task routes

Create a task:

```sh
curl -sS -X POST "$BASE/api/tasks" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"README capture task"}'
```

```json
{
  "id": 22,
  "userId": 2,
  "title": "README capture task",
  "status": "todo",
  "priority": "medium",
  "createdAt": 1796329311,
  "deletedAt": null,
  "attachment": null
}
```

List the authenticated user's tasks:

```sh
curl -sS "$BASE/api/tasks" -H "Authorization: Bearer $TOKEN"
```

```json
{
  "items": [
    {
      "id": 11,
      "userId": 2,
      "title": "Sample task 1 for Admin",
      "status": "todo",
      "priority": "low",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 12,
      "userId": 2,
      "title": "Sample task 2 for Admin",
      "status": "in-progress",
      "priority": "medium",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 13,
      "userId": 2,
      "title": "Sample task 3 for Admin",
      "status": "done",
      "priority": "high",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 14,
      "userId": 2,
      "title": "Sample task 4 for Admin",
      "status": "todo",
      "priority": "low",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 15,
      "userId": 2,
      "title": "Sample task 5 for Admin",
      "status": "in-progress",
      "priority": "medium",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 16,
      "userId": 2,
      "title": "Sample task 6 for Admin",
      "status": "done",
      "priority": "high",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 17,
      "userId": 2,
      "title": "Sample task 7 for Admin",
      "status": "todo",
      "priority": "low",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 18,
      "userId": 2,
      "title": "Sample task 8 for Admin",
      "status": "in-progress",
      "priority": "medium",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 19,
      "userId": 2,
      "title": "Sample task 9 for Admin",
      "status": "done",
      "priority": "high",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 20,
      "userId": 2,
      "title": "Sample task 10 for Admin",
      "status": "todo",
      "priority": "low",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 22,
      "userId": 2,
      "title": "README capture task",
      "status": "todo",
      "priority": "medium",
      "createdAt": 1796329311,
      "deletedAt": null,
      "attachment": null
    }
  ],
  "page": 1,
  "limit": 20,
  "total": 11
}
```

Filter and paginate (`total` is the count before pagination, after filtering):

```sh
curl -sS "$BASE/api/tasks?page=1&limit=2&status=todo" \
  -H "Authorization: Bearer $TOKEN"
```

```json
{
  "items": [
    {
      "id": 11,
      "userId": 2,
      "title": "Sample task 1 for Admin",
      "status": "todo",
      "priority": "low",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    },
    {
      "id": 14,
      "userId": 2,
      "title": "Sample task 4 for Admin",
      "status": "todo",
      "priority": "low",
      "createdAt": 1796329289,
      "deletedAt": null,
      "attachment": null
    }
  ],
  "page": 1,
  "limit": 2,
  "total": 5
}
```

Read one task:

```sh
curl -sS "$BASE/api/tasks/22" -H "Authorization: Bearer $TOKEN"
```

```json
{
  "id": 22,
  "userId": 2,
  "title": "README capture task",
  "status": "todo",
  "priority": "medium",
  "createdAt": 1796329311,
  "deletedAt": null,
  "attachment": null
}
```

Update it:

```sh
curl -sS -X PUT "$BASE/api/tasks/22" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"README updated task","status":"done","priority":"high"}'
```

```json
{
  "id": 22,
  "userId": 2,
  "title": "README updated task",
  "status": "done",
  "priority": "high",
  "createdAt": 1796329311,
  "deletedAt": null,
  "attachment": null
}
```

Soft-delete it:

```sh
curl -sS -X DELETE "$BASE/api/tasks/22" -H "Authorization: Bearer $TOKEN"
```

```json
{ "ok": true }
```

Restore it:

```sh
curl -sS -X POST "$BASE/api/tasks/22/restore" \
  -H "Authorization: Bearer $TOKEN"
```

```json
{
  "id": 22,
  "userId": 2,
  "title": "README updated task",
  "status": "done",
  "priority": "high",
  "createdAt": 1796329311,
  "deletedAt": null,
  "attachment": null
}
```

Get the current user's task summary:

```sh
curl -sS "$BASE/api/me/summary" -H "Authorization: Bearer $TOKEN"
```

```json
{ "todo": 4, "in-progress": 3, "done": 4, "total": 11 }
```

List users as an administrator:

```sh
curl -sS "$BASE/api/admin/users" -H "Authorization: Bearer $TOKEN"
```

```json
[
  { "id": 1, "email": "alice@example.com", "role": "user", "createdAt": 1796329289 },
  { "id": 2, "email": "admin@example.com", "role": "admin", "createdAt": 1796329289 },
  { "id": 3, "email": "readme.user@example.com", "role": "user", "createdAt": 1796329310 }
]
```

### Attachments, docs, and WebSockets

The test upload contained a 1-pixel PNG. Recreate it and upload it:

```sh
printf '%s' \
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rXcAAAAASUVORK5CYII=' \
  | base64 -D > tmp_readme.png
curl -sS -X POST "$BASE/api/tasks/22/attachment" \
  -H "Authorization: Bearer $TOKEN" \
  -F 'file=@tmp_readme.png;type=image/png'
```

```json
{
  "id": 22,
  "userId": 2,
  "title": "README updated task",
  "status": "done",
  "priority": "high",
  "createdAt": 1796329311,
  "deletedAt": null,
  "attachment": "5c1048ec-06b6-4294-8024-69b466fb0ca9.png|image/png"
}
```

Download the raw bytes (the downloaded file compared equal to the uploaded file):

```sh
curl -sS "$BASE/api/tasks/22/attachment" \
  -H "Authorization: Bearer $TOKEN" \
  -o downloaded.png \
  -w 'HTTP %{http_code}; Content-Type: %{content_type}; bytes=%{size_download}\n'
```

```text
HTTP 200; Content-Type: image/png; bytes=68
```

OpenAPI document summary:

```sh
curl -sS "$BASE/openapi.json" | jq '{openapi, info, paths: (.paths | keys)}'
```

```json
{
  "openapi": "3.0.0",
  "info": {
    "title": "Tasks API",
    "version": "1.0.0"
  },
  "paths": [
    "/api/admin/users",
    "/api/me/summary",
    "/api/tasks",
    "/api/tasks/{id}",
    "/api/tasks/{id}/attachment",
    "/api/tasks/{id}/restore",
    "/auth/login",
    "/auth/register",
    "/health",
    "/healthz",
    "/readyz"
  ]
}
```

Swagger UI:

```sh
curl -sS -o /dev/null -w 'HTTP %{http_code}; Content-Type: %{content_type}\n' \
  http://127.0.0.1:8099/docs
```

```text
HTTP 200; Content-Type: text/html; charset=UTF-8
```

Unauthenticated WebSocket attempts are rejected before upgrade:

```sh
curl -sS 'http://127.0.0.1:8099/ws?token=invalid'
```

```json
{ "error": "unauthorized" }
```

## My own log (R8)

1. **Ungraded UI lint:** `error[jsx-button-has-type]` in `ui/src/App.tsx`. The UI is
   outside the graded backend scope, so `deno lint src/ tests/ scripts/` was used during
   development and `"lint": { "exclude": ["ui"] }` was added to `deno.json`.
2. **Formatting after workspace setup:** `deno fmt --check` failed because
   `.vscode/settings.json` had incorrect indentation. Running `deno fmt` corrected it.
3. **Existing SQLite schema:** `CREATE TABLE IF NOT EXISTS` did not alter the existing
   `tasks.db` after `deleted_at` and `attachment` columns were added. The stale local DB
   files were removed and Drizzle Kit migrations were adopted so existing databases can be
   upgraded explicitly.
4. **Turso CLI and region:** `zsh: command not found: turso`; after resolving CLI access,
   the requested location failed with `invalid location lhr: invalid location: lhr`. The
   database was created from Turso Cloud in `aws-eu-central-1` (Frankfurt).
5. **Deno Deploy account availability:** `New signups are closed` and
   `The requested authorization has expired` appeared on `console.deno.com`. The platform
   sunset notice was documented. I deployed the API to Render at
   `https://mis233-assignment5.onrender.com` and verified its live health/readiness
   endpoints, registration, login, and authenticated task creation with `curl`. The
   production database connection was also verified with Turso libSQL, and the container
   deployment was tested locally.
6. **zsh curl paste:** `curl: option : blank argument where content is expected` was
   caused by zsh escaping semicolons as `\;` in a multi-line paste. Quoting the `curl -w`
   format string and avoiding escaped semicolons fixed the command.

## Claimed Bonuses (ALL 20)

### Bonus 1: Migrations with Drizzle Kit

`drizzle.config.ts` points Drizzle Kit at `src/schema.ts`; generated migrations are
checked in under `drizzle/`. Startup applies the checked-in migrations through the libSQL
migrator.

### Bonus 2: Soft delete, restore and a transaction

`DELETE /api/tasks/:id` stamps `deleted_at`; list/detail/summary/update queries exclude
deleted tasks. The owner can restore one with `POST /api/tasks/:id/restore`. Registration
inserts the user and its `Welcome!` task in one transaction.

### Bonus 3: Joins and the N+1 problem

`GET /api/me/summary` groups task counts by status in one query. The helper
`compareNPlusOneQueryCounts(db, userId)` contrasts one task query plus one user lookup per
active task with a single joined query: for three tasks, four queries versus one.

### Bonus 4: Indexes and EXPLAIN

Run:

```sh
deno run -A scripts/bench_index.ts
```

Captured output from this run:

```text
WITHOUT idx_tasks_user_status query plan: [{"id":2,"parent":0,"notused":0,"detail":"SCAN tasks"}]
WITHOUT idx_tasks_user_status execution time: 2.310 ms
WITH idx_tasks_user_status query plan: [{"id":3,"parent":0,"notused":0,"detail":"SEARCH tasks USING INDEX idx_tasks_user_status (user_id=? AND status=?)"}]
WITH idx_tasks_user_status execution time: 1.619 ms
```

The benchmark seeds 20,000 tasks. Timings vary with machine load and database cache.

### Bonus 5: Seed data

Run the seed script twice against a temporary database:

```sh
DATABASE_URL=file:./tmp_seed.db deno task seed
DATABASE_URL=file:./tmp_seed.db deno task seed
```

Both real runs printed:

```text
Task seed deno run -A scripts/seed.ts
Seeded demo users and sample tasks.
```

The second run did not add duplicate users or tasks. A direct count after both runs was:

```sh
deno eval 'import { createClient } from "@libsql/client"; const c = createClient({url:"file:./tmp_seed.db"}); const users = await c.execute("SELECT COUNT(*) AS count FROM users"); const tasks = await c.execute("SELECT COUNT(*) AS count FROM tasks"); console.log(JSON.stringify({users: users.rows[0].count, tasks: tasks.rows[0].count})); await c.close();'
```

```json
{ "users": 2, "tasks": 20 }
```

The script refuses to run when `APP_ENV=production`.

### Bonus 6: A connection pool (Postgres or SQLite)

**Option B — SQLite.** `Pool<Client>` defaults to three libSQL clients. `acquire()` uses
an available client or queues the caller FIFO; `release()` hands a client to the next
waiter; `use()` releases it in `finally`. File-backed clients set
`PRAGMA journal_mode=WAL` and `PRAGMA busy_timeout=5000`. This supports multiple readers
and limits concurrent work, while SQLite serializes writers. A PostgreSQL pool would
typically use independent connections to a server built for concurrent transactions and
writes.

### Bonus 7: JWT instead of sessions

Login signs an HS256 JWT with `jose`; protected routes verify it and load the user's
current role. `JWT_SECRET` comes from validated configuration and must not use the
development default in production. The legacy `sessions` table remains in the schema but
is not used for active login.

### Bonus 8: OpenAPI and a docs page

REST endpoints are registered with `@hono/zod-openapi`. `/openapi.json` publishes the
OpenAPI 3.0 document, including the Bearer JWT security scheme; `/docs` serves Swagger UI.

### Bonus 9: Roles (RBAC)

Users have `user` or `admin` roles. `requireAuth` loads the current role, and
`requireRole("admin")` protects `/api/admin/users`. The seed script creates an admin demo
account; the endpoint returns only ID, email, role, and creation timestamp.

### Bonus 10: Logging and request ids

Each request gets an `x-request-id` response header and one structured JSON log line with
request ID, method, path, status, and elapsed milliseconds. Request bodies, passwords, and
bearer tokens are not logged.

### Bonus 11: Health, readiness and configuration

`GET /healthz` is a liveness check; `GET /readyz` probes the database with `SELECT 1`.
`src/config.ts` validates `PORT`, `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `JWT_SECRET`,
`APP_ENV`, and optional admin/upload settings, and rejects the development JWT secret in
production.

### Bonus 12: File upload

Task attachments accept PNG/JPEG files up to 1,000,000 bytes. Upload names are generated
UUID filenames, not user-provided filenames. Owners can download the stored bytes with the
matching content type; task ownership is checked for both operations.

### Bonus 13: WebSocket live updates

`GET /ws?token=<JWT>` validates the token and confirms the user before upgrading. Open
sockets are grouped by user ID and receive only that user's task create, update, delete,
and restore events.

### Bonus 14: A background job with Deno.cron

`src/main.ts` registers a daily 03:00 cron job. `purgeOldDone(db, 30)` removes completed
tasks older than 30 days and reports the number removed.

### Bonus 15: Rate limit on login

Login failures are tracked per normalized email in a per-app map. Five failures start a
60-second window; further attempts receive `429` and a `Retry-After` header until reset.
Successful login clears the entry.

### Bonus 16: A cache with Deno KV

Task detail responses are cached for 60 seconds with keys scoped by user ID and task ID.
Updates, soft deletes, restores, and attachment changes invalidate the owner's cached
entry. `createApp` supports injected KV stores and closes stores it owns.

### Bonus 17: Docker

The `denoland/deno:2.9.8` image runs as the non-root `deno` user. The built image was 403
MB; the application/dependency content is approximately 100 MB, with the remainder coming
from the runtime/base image and layers. `/data` is intended for a persistent volume, and
`/app/uploads` is writable by the runtime user.

The persistence check used `docker volume create tasksdata` and ran the container with
`-v tasksdata:/data`. Registering `docker-persistence@example.com` returned
`{"id":1,"email":"docker-persistence@example.com"}` with HTTP `201`. After stopping,
removing, and recreating the container with the same volume, registration returned
`{"error":"email already exists"}` with HTTP `409`.

The image grants only the runtime capabilities used by the app: `--allow-net` for the HTTP
server and remote libSQL, `--allow-env` for configuration, `--allow-read` for migrations,
`--allow-write` for SQLite/uploads, `--allow-ffi` for native libSQL support, and
`--allow-sys` for runtime system information. The two unstable flags enable Deno KV and
cron.

### Bonus 18: Continuous integration

GitHub Actions runs formatting, lint, type-checking, and tests on pushes and pull
requests:

- Actions page: https://github.com/mrfurkanyilzm-code/mis233-assignment5/actions
- Green CI run on commit `cd8be40`:
  https://github.com/mrfurkanyilzm-code/mis233-assignment5/actions/runs/47190564525
- Red CI run on commit `30aa805`:
  https://github.com/mrfurkanyilzm-code/mis233-assignment5/actions/runs/47190599556

The red run was intentional: a temporary failing test was committed to demonstrate that
the workflow reports test failures. The deliberate failure was removed afterward.

### Bonus 19: Deploy

The application supports a remote Turso/libSQL URL and auth token through
`createClient({ url, authToken })`, using the same Drizzle schema and migrations as local
SQLite. The production database URL used was
`libsql://mis233-tasksapi-mrfurkanyilzm-code.aws-eu-central-1.turso.io`.

The live API is deployed at **https://mis233-assignment5.onrender.com**. These responses
were captured from the public deployment. A fresh test account was created for this
verification; its password and the resulting JWT are deliberately not included here.

Health:

```sh
curl -sS https://mis233-assignment5.onrender.com/health
```

```text
{"ok":true}
HTTP 200
```

Readiness:

```sh
curl -sS https://mis233-assignment5.onrender.com/readyz
```

```text
{"ready":true}
HTTP 200
```

Register a test user (password redacted):

```sh
curl -sS -X POST https://mis233-assignment5.onrender.com/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"mis233-live-check-1796329533@example.com","password":"<redacted>"}'
```

```text
{"id":2,"email":"mis233-live-check-1796329533@example.com"}
HTTP 201
```

Login (the response contains a real JWT, shown redacted):

```sh
curl -sS -X POST https://mis233-assignment5.onrender.com/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"mis233-live-check-1796329533@example.com","password":"<redacted>"}'
```

```json
{"token":"<redacted JWT>"}
HTTP 200
```

Create a task using that login's bearer token (token redacted):

```sh
curl -sS -X POST https://mis233-assignment5.onrender.com/api/tasks \
  -H 'Authorization: Bearer <redacted JWT>' \
  -H 'Content-Type: application/json' \
  -d '{"title":"Live deployment README verification"}'
```

```text
{"id":3,"userId":2,"title":"Live deployment README verification","status":"todo","priority":"medium","createdAt":1796329537,"deletedAt":null,"attachment":null}
HTTP 201
```

An earlier deployment verification against the Turso-backed instance recorded this
registration response:

```text
POST /auth/register -> HTTP 201
{"id":1,"email":"turso-live@example.com"}
```

Login returned HTTP `200` with a JWT; the bearer value is intentionally not reproduced:

```json
{ "token": "<redacted JWT>" }
```

The Turso calls could not be replayed during this capture because this workspace has no
`DATABASE_AUTH_TOKEN`. No database credential, password, or usable JWT is stored here.

The Deno Deploy signup flow displayed `New signups are closed` and
`The requested authorization has expired` at `console.deno.com`, a platform sunset/
authorization notice. The Turso CLI attempt first failed with
`zsh: command not found:
turso`; the CLI region `lhr` was rejected with
`invalid location lhr: invalid location:
lhr`. Creating the database through the Turso
Cloud UI in `aws-eu-central-1` (Frankfurt) resolved the region issue. Deployment was then
verified with remote Turso libSQL and the Docker container.

### Bonus 20: Git repository

Repository: https://github.com/mrfurkanyilzm-code/mis233-assignment5

The project has a multi-commit development history, including separate commits for core
API steps, migrations/pooling/seed, JWT/config/RBAC, live API features, and Docker/CI/
Turso support.
