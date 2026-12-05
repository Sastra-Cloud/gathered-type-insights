<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Gathered Type Insights

A self-hosted analytics dashboard: collectors read each source's API daily into Postgres, and the Next.js
pages read only from the database. The README explains setup, sources and deployment.

## Rules

- Every protected page and server action calls `requireUser`, `requireAdmin` or `currentUser`
  before reading data. A cookie in the proxy is only a routing check. Admin-only actions recheck
  the role inside the action.
- Collectors use HTTPS for remote sources, send API tokens in headers and never follow a link to
  another host. HTTP loopback is only for local development.
- Pin every direct dependency to an exact version.
- Collectors never write to a source. Every token is read-only; do not add a write scope.
- Secrets live in environment variables only. Never commit `.env`, a service account key or a token,
  and never log a URL that carries one (`redact` in `src/collectors/http.ts`).
- A collector failure must not lose other data: report a per-property or per-metric problem as a
  warning and keep going. Throw only when the whole source is unusable.
- Unique counts (visitors, reach, active installs) cannot be summed across days. Store the source's
  own rolling figure or show an average, and say which in the label.
- Each channel keeps its fixed color (`src/config/channels.ts`). Do not assign chart colors by rank.
- Every collector change needs a test with a fake `fetch` in the collector or security tests.
- Schema changes go through `pnpm db:generate`; commit the generated migration.
- Run `pnpm typecheck && pnpm lint && pnpm test` before committing.

## Database backups

The app dumps its own Postgres database and uploads it to a private S3-compatible bucket.
Code lives in `src/backup/`. Admins change the schedule and retention on the Account page
(`src/app/(dashboard)/account/backup-actions.ts`). An hourly check in the web process
(`startBackupSchedule`, started from `src/instrumentation.ts`) runs a backup when one is due.
The runtime image installs `pg_dump` from Alpine's `postgresql$PG_CLIENT_VERSION-client`
package (default 19).

Environment variables: `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`,
`BACKUP_S3_SECRET_ACCESS_KEY`, and optional `BACKUP_S3_REGION` (default `auto`) and
`BACKUP_S3_PREFIX` (default `gathered-type-insights`).

Do not break these invariants:

- Backups go only to `BACKUP_S3_BUCKET`. Never fall back to a media or uploads bucket.
- Never log or return the storage credentials, the database password, or a connection string
  that contains one.
- Without all four required variables the feature is inert: the app still builds, starts and
  passes tests.
- Schema changes stay additive, in `drizzle/`, and must not touch existing tables.
- A backup failure must not take down the app, its health check or collection.
- Retention deletes only object names that match this database's backup keys under its prefix (`<prefix>/<database-name>-<stamp>.dump`). It does not use the history table and it does not delete another database's files. Each installation needs its own bucket or its own `BACKUP_S3_PREFIX`.
