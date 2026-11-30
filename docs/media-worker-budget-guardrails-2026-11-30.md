# Media worker budget guardrails — 2026-11-30
- Immediate job dispatch is enabled when the scoped Actions token exists; a 30-minute schedule is the fallback.
- The repository is public, so standard hosted Actions runners are free of the private-repository minute allowance; worker drains remain bounded by a single production concurrency group, a 12-minute timeout, and two internal slots.
- 2 isolated slots, 1 claimed job per slot: up to 2 jobs/run and 6 jobs/day.
- Queue: 20 queued/running jobs globally; 3 per company.
- Private inputs: 50 MB/task, 400 MB global reservation, 10 files/task, 50 MB/file.
- Outputs: 10 artifacts and 10 MB total/job.
- Private input/output objects expire after 48 hours; cleanup runs before every scheduled preflight and fails closed.
- Expired output paths are cleared while task result/receipt history is retained with an explicit expiry marker.
- At 6 jobs/day, output storage is ~120 MB for 48h; global inputs are capped at 400 MB, below the 1 GB Free storage allowance with headroom. Other Autopolis CI/PR runs still consume Actions minutes.
