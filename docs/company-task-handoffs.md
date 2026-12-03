# Company task dependencies and handoffs

This feature is draft-only. The SQL migrations have not been applied to the hosted Supabase project. A DDL-only core baseline was added from the table definitions in `supabase/schema.sql`; it excludes demo/seed inserts and uses `IF NOT EXISTS` so it can initialize fresh local databases while remaining additive when the existing schema has already been installed.

## Dependency direction

A dependency row uses `task_id` as the downstream/consumer task and `depends_on_task_id` as its upstream/producer task. A downstream task is dispatchable only when every producer task is `done` and every corresponding handoff is `accepted`.

## API

All actions use `POST /api/company-handoff`. `link` and `assign_reviewer` use the owner lifecycle bearer token. `submit`, `accept`, and `reject` require a valid Supabase Auth user access token.

### Assign a QC or receiver reviewer

Owner-only action. Assign an existing Supabase Auth user to a company-specific reviewer role.

```json
{
  "action": "assign_reviewer",
  "company_id": 12,
  "user_id": "Supabase Auth UUID",
  "role": "receiver"
}
```

Use `role: "qc"` to assign a QC reviewer. Reviewer assignments are stored in the draft migration's `company_handoff_reviewers` table.

Owner can deactivate an assignment with `{ "action": "remove_reviewer", "reviewer_id": 7 }`.

### Link a prerequisite

```json
{
  "action": "link",
  "task_id": 220,
  "depends_on_task_id": 219,
  "acceptance_criteria": ["deliverable matches approved spec", "QC checks pass"]
}
```

The downstream task must still be queued. The API rejects missing tasks, duplicate edges, self-dependencies, and cycles.

### Submit the producer artifact

```json
{
  "action": "submit",
  "dependency_id": 18,
  "artifact_uri": "https://artifacts.example.com/deliverable.zip",
  "artifact_version": 1,
  "artifact_sha256": "64-character-hex-sha256",
  "spec_version": "spec-v1",
  "qc_evidence": {
    "checks": [{"name": "integrity", "passed": true}]
  }
}
```

Call with the producer company's assigned QC user's Supabase access token. The producer task must be complete. Artifact URI, SHA-256, positive version, spec version and QC checks are required. Every QC check must have a non-empty name and `passed: true`; failed or incomplete checks cannot be submitted. Reviewer identity is taken from the verified token, not a request-body label.

### Accept or reject

```json
{ "action": "accept", "dependency_id": 18 }
```

```json
{ "action": "reject", "dependency_id": 18, "reason": "Missing required source files" }
```

Call with an access token for an active receiver reviewer assigned to the downstream company. Only submitted handoffs can be accepted/rejected. Rejection requires a reason; the verified receiver identity is recorded.

## Invalidation

Resubmitting a producer artifact or re-queueing its task marks accepted/submitted downstream handoffs `stale` recursively. Stale handoffs must be resubmitted and reviewed before downstream tasks can run.

## State values

`pending → submitted → accepted` or `rejected`; upstream changes can transition submitted/accepted records to `stale`.

## Security / rollout

Receiver and QC decisions are checked against Supabase Auth user IDs and company-scoped reviewer assignments. Reviewer assignment itself is owner-token protected. The migration is draft-only; deploy the schema before enabling the API. Review reviewer assignment controls and add a company admin UI before production rollout. Do not merge/deploy without approval.
