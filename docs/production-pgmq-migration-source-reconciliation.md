# Production migration source reconciliation: durable video PGMQ

- Production migration history contains version 20261201174039, name durable_video_render_pgmq_queue.
- The SQL file restored in this branch is copied byte-for-byte from supabase_migrations.schema_migrations.statements[1].
- The PGMQ extension, queue autopolis_video_render, and public enqueue/claim/heartbeat/ack RPCs are already present in production.
- This PR restores missing source history to GitHub main; it is not a request to reapply the migration.
- Do not run this SQL manually against production. The migration is already applied and pgmq.create is not intended as a repeatable operation.
- Before a clean-room replay, run the repository's disposable PostgreSQL 17 migration replay workflow.
