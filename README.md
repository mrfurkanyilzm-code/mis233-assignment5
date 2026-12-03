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
