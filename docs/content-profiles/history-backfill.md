# Historical video fingerprint backfill

## Live audit (2026-12-02)

The database currently has 6 published `social_publish_jobs` and 6 published `video_render_jobs`. The published render jobs' `qc_report.content_candidate` is null. These legacy videos therefore do not have the visual/text fingerprints required by the new Diversity Gate.

## Fail-closed behavior

- A new draft is rejected if any of the last 20 eligible historical videos is missing keyframe pHash, color histogram, shot-length distribution, description or thumbnail/cover fingerprint.
- Do not synthesize or copy fingerprints from another video. Do not mark legacy videos as diverse based on metadata alone.
- The current prototype similarity matrix compares the 10 new animatics with one another only; it is not the historical-video backfill.

## Backfill procedure

1. Retrieve the exact MP4 for each published job using its stored `video_url` or verified public `provider_url`.
2. Run the same versioned `content_analyzer` against the actual MP4, and extract the actual thumbnail/cover frame used by the publishing workflow.
3. Populate the historical candidate with title, description, script/captions where available, profile/template if known, 8 keyframe pHashes, color histogram, shot-length distribution and thumbnail/cover pHash.
4. Verify the analyzer version, source video ID and SHA-256 match the stored media before writing `qc_report.content_candidate`.
5. If the original MP4 or thumbnail cannot be retrieved, leave the fingerprint missing and keep the gate rejecting until an owner-reviewed backfill is available.

Backfill is not authorized to upload, change visibility, or mark any task passed. It only adds measured history evidence after verification.