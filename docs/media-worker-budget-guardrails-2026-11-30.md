# Media worker budget guardrails — 2026-11-30
- Immediate job dispatch is enabled when the scoped Actions token exists; a 30-minute schedule is the fallback.
- The repository is public, so standard hosted Actions runners are free of the private-repository minute allowance; worker drains remain bounded by a single production concurrency group, a 12-minute timeout, and two internal slots.
- 2 isolated slots, 1 claimed job per slot: up to 2 jobs/run and 6 jobs/day.
- Queue: 20 queued/running jobs globally; 3 per company.
- Private inputs: 50 MB/task, 400 MB global reservation, 10 files/task, 50 MB/file.
- Outputs: 10 artifacts and 10 MB total/job.
- Private input/output objects expire after 48 hours; cleanup runs before every scheduled preflight and fails closed.
- Expired output paths are cleared while task result/receipt history is retained with an explicit expiry marker.
- Tracked output storage is hard-capped at 200 MB (includes 48-hour completed outputs plus 10 MB reservations for queued/running jobs); input reservations are capped at 400 MB. Combined media reservation is 600 MB, leaving about 400 MB for other project buckets under the 1 GB Free storage quota. The project-wide total can still exceed quota if other buckets already use that headroom.
