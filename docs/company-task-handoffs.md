# Company task dependencies and handoffs

This feature is draft-only. The SQL migration is additive and has not been applied.

## Dependency direction

A dependency row uses `task_id` as the downstream/consumer task and `depends_on_task_id` as its upstream/producer task. A downstream task is dispatchable only when every producer task is `done` and every corresponding handoff is `accepted`.

## API

All requests use `POST /api/company-handoff` with the owner lifecycle bearer token.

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
    "reviewer": "qc-reviewer",
    "checks": [{"name": "integrity", "passed": true}]
  }
}
```

The producer task must be complete. Artifact URI, SHA-256, positive version, spec version and QC evidence are required.

### Accept or reject

```json
{ "action": "accept", "dependency_id": 18, "accepted_by": "receiver-review" }
```

```json
{ "action": "reject", "dependency_id": 18, "reason": "Missing required source files" }
```

Only submitted handoffs can be accepted/rejected. Rejection requires a reason.

## Invalidation

Resubmitting a producer artifact or re-queueing its task marks accepted/submitted downstream handoffs `stale` recursively. Stale handoffs must be resubmitted and reviewed before downstream tasks can run.

## State values

`pending → submitted → accepted` or `rejected`; upstream changes can transition submitted/accepted records to `stale`.

## Security limitation in this draft

The owner lifecycle token authorizes link/submit/accept/reject. `accepted_by` and QC reviewer are audit labels only; they are not separately authenticated receiver/QC identities. A true company-specific role/identity model is required before production use. Do not merge/deploy this draft until that is reviewed.
