# Media worker budget guardrails — 2026-11-30
- Immediate job dispatch is enabled when the scoped Actions token exists; a 30-minute schedule is the fallback.
- The repository is public, so standard hosted Actions runners are free of the private-repository minute allowance; worker drains remain bounded by a single production concurrency group, a 12-minute timeout, and two internal slots.
- 2 isolated slots, 1 claimed job per slot: up to 2 jobs/run and 6 jobs/day.
- Queue: 20 queued/running jobs globally; 3 per company.
- Private inputs: 50 MB/task, 400 MB global reservation, 10 files/task, 50 MB/file.
- Outputs: 10 artifacts and 10 MB total/job.
- Private input/output objects expire after 48 hours; cleanup runs before every scheduled preflight and fails closed.
- Expired output paths are cleared while task result/receipt history is retained with an explicit expiry marker.
- Completed source bundles are cleared immediately, diagnostic logs are capped at 12 KB, and terminal job rows are pruned after 14 days.
- Tracked output storage is hard-capped at 200 MB (includes 48-hour completed outputs plus 10 MB reservations for queued/running jobs); input reservations are capped at 400 MB. Combined media reservation is 600 MB, leaving about 400 MB for other project buckets under the 1 GB Free storage quota. The project-wide total can still exceed quota if other buckets already use that headroom.

## Verified external archive (R2, opt-in until credentials are configured)
- The worker asks the Render media-worker API whether archive R2 is configured. If not, it keeps the existing temporary Supabase path and the 10 MB/job cap.
- When configured, output files stream directly from the ephemeral worker to a private R2 bucket; they do not pass through Supabase Storage.
- Render environment keys required: `MEDIA_ARCHIVE_R2_ACCOUNT_ID`, `MEDIA_ARCHIVE_R2_BUCKET`, `MEDIA_ARCHIVE_R2_ACCESS_KEY_ID`, `MEDIA_ARCHIVE_R2_SECRET_ACCESS_KEY`. Keep the bucket private and use a scoped R2 key with object read/write only for this bucket. No R2 secret is sent to GitHub Actions; Render signs short-lived PUT and HEAD URLs.
- Worker computes SHA-256, uploads with the digest as object metadata, then HEAD-verifies remote byte size and digest before sending the terminal receipt. Failed verification means the job fails and the archive receipt is not accepted.
- Verified archive manifests are stored in `autopolis_private.media_archive_receipts`. Archived job rows remain available as the signed-download index (they are not pruned while artifact receipts remain); the separate manifest index also survives. R2 final objects are not automatically deleted.
- R2 mode limits: 10 files/job, 2 GB/file, 4 GB/job. The workflow remains bounded by a 12-minute runner timeout; large cinematic renders are not capacity-certified by these limits and must pass measured benchmarks first.
- Supabase cleanup only removes explicitly marked intermediate objects or final Supabase objects with a verified archive receipt. Unclassified output defaults to final and fails closed (retained).
- R2 Standard free allowance is 10 GB-month, 1 million Class A and 10 million Class B operations monthly; egress is free. Above free storage, Standard is $0.015/GB-month. Track account-wide usage before raising archive quotas.
