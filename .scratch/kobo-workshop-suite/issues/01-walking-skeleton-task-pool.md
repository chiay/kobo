# 01 — Walking Skeleton: Default Project & Task Pool Tracer Bullet

**What to build:** Stand up the end-to-end Kobo workshop tracer bullet across the shared contracts, backend server (connected to MongoDB), MCP server (`stdio` and `Streamable HTTP`), and web dashboard so that a `default` Project is available out of the box and both a human Foreman (via the dashboard) and an AI Artisan (via MCP tools and `kobo://` resources) can create, list, inspect, filter, and modify Tasks in the Task Pool, verified across both high-level testing seams.

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [ ] Starting the backend automatically and idempotently seeds the `default` Project in MongoDB (using configured database name and auth source) so Tasks created without an explicit project belong to `default`.
- [ ] A Foreman can create a new Task (title, markdown description, priority, tags, and `requiredCapabilities`), view all Tasks in a filterable dashboard table, open a Task detail drawer, and edit non-terminal Task fields.
- [ ] An Artisan connected to the MCP server (both over `stdio` and over `Streamable HTTP`) can invoke `create_task`, `get_task`, `list_tasks` (filtering by status, tags, or `requiredCapabilities`), and `update_task`, with all mutations routed strictly through the backend HTTP interface rather than direct database access.
- [ ] An Artisan can read the `kobo://projects`, `kobo://tasks/ready`, and `kobo://tasks/{taskId}` MCP resources and receive up-to-date workshop state.
- [ ] Newly created Tasks with no unmet scheduling constraints immediately enter the `ready` state and record an initial `created` entry in their Activity Log.
- [ ] Automated tests establish both agreed seams: (1) the Workshop System Seam driving a live MCP client and Foreman HTTP client against the booted backend and an isolated test MongoDB database, and (2) the Dashboard Seam exercising Foreman Task creation, listing, filtering, and editing in the UI.
