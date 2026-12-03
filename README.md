<!-- Muhammet Furkan Yılmaz - 2024502108 -->

# Tasks API: STUDENT NAME, STUDENT NUMBER

## Run it

    cp .env.example .env
    deno task dev        # API on http://localhost:8000
    deno task test       # all tests
    deno task check      # type-check

## Try it in a browser (given, not graded)

`ui/` is a small React page that calls your API (log in, add, advance and delete tasks).
Start the API first, then in a second terminal:

    deno task ui:install   # once
    deno task ui:dev       # UI on http://localhost:5173

The UI uses your routes exactly as described in the handout, so it starts to work as soon
as register, login and the task routes do.

## Design decisions (R8)

Tables, routes, and why. In your own words.

## API with curl (R8)

One working `curl` command with its real output for every route.

## My own log (R8)

At least five real things that went wrong or surprised you, with the exact error message.

## Bonuses claimed

- Bonus 1: Drizzle Kit schema migrations
- Bonus 2: Soft delete, restore, and transactional registration
- Bonus 3: Grouped task summary and N+1 comparison
- Bonus 4: Composite task index and query-plan benchmark
- Bonus 5: Idempotent demo data seed
- Bonus 6 Option B: SQLite libSQL client pool

### Benchmark snapshot

Run `deno run -A scripts/bench_index.ts` to seed 20,000 tasks and print both query plans
and timings. One local run scanned the table in 1.978 ms without the composite index and
used `idx_tasks_user_status` in 1.595 ms with it; timings vary by machine and cache state.

`compareNPlusOneQueryCounts(db, userId)` in `src/summary_benchmark.ts` compares one task
query plus one user query per active task against a single join. For three active tasks,
that is four queries versus one.

## Deployment

The API supports both local SQLite and hosted Turso/libSQL. Configure `DATABASE_URL` with
the database URL and, for authenticated remote databases, set `DATABASE_AUTH_TOKEN`. Set
`JWT_SECRET` to a strong secret in production; the application rejects the development
default when `APP_ENV=production`. Set `PORT` as required by the hosting platform.

Build and run the Docker image with persistent storage for the local SQLite database:

    docker build -t tasks-api .
    docker run --rm -p 8000:8000 -v tasks-data:/data tasks-api

For Turso, provide the remote URL and token through environment variables instead:

    docker run --rm -p 8000:8000 \
      -e APP_ENV=production \
      -e JWT_SECRET=replace-with-a-strong-secret \
      -e DATABASE_URL=libsql://your-database.turso.io \
      -e DATABASE_AUTH_TOKEN=your-token \
      tasks-api

The GitHub Actions workflow runs formatting, lint, type-check, and tests for pushes and
pull requests. The ungraded `ui/` directory is excluded from lint.

### Additional bonuses claimed

- Bonus 17: Docker image and `.dockerignore`
- Bonus 18: GitHub Actions CI
- Bonus 19: Remote Turso/libSQL authentication token support
- Bonus 20: Bare `deno lint` excludes the ungraded UI
