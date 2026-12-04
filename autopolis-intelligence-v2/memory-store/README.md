# Autopolis Memory Store v2

Provider-neutral memory API prototype with strict tenant/user isolation.

## Status

This is an **in-memory prototype only**. It is not persistent, not wired to Supabase, and must not be treated as production memory until a persistence adapter, auth mapping, RLS migration and retention/deletion verification are completed.

## API

- remember / retrieve
- update with version and provenance
- supersede old facts with a new active fact
- contradict old facts with a new active fact
- forget via soft-delete and hide forgotten content from retrieve
- provenance history
- idempotency keys scoped to tenant + user + operation target

## Run tests

From the repository root: `npm test`

Or from this package: `npm test`

Node.js 20+; no third-party dependencies.
