# Video worker production source sync

This branch copies the exact worker files from the Render-deployed feature branch into main so the deployed worker implementation is reviewable and reproducible from the canonical branch.

Scope copied:
- root and render-worker Dockerfiles
- durable PGMQ client, provider router, recipe extractor and worker API
- requirements and the deployed worker's Python tests
- exact PGMQ migration source recovered from production migration history

The Render video worker currently runs from feat/autopolis-studio-implementation-order, not main. This PR intentionally copies only render-worker files and the already-applied PGMQ migration; it does not merge the 288-ahead/28-behind feature branch or unrelated app changes.

Production PGMQ is already enabled and the worker claimed/heartbeated/acked a private test message. That render reached the Voice Studio TTS stage but failed because the Voice Studio service returned HTTP 502. Voice readiness warmup is tracked separately in PR #139.

Do not manually reapply the restored migration to production. The migration is already present in supabase_migrations history.
