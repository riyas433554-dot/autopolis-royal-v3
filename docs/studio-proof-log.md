# Studio Blueprint and Tool Proof Log

Evidence is never inferred from a planned command. Empty references, unavailable tools or unexecuted checks remain **NOT RUN** or **BLOCKED**.

## Tier 1 — gdtoolkit fixture

- Fixture: `fixtures/gdtoolkit/recipe_probe.gd`
- Command: `gdlint fixtures/gdtoolkit/recipe_probe.gd`
- Expected: exit 0; no lint findings.
- Status: **NOT RUN** — gdtoolkit was not installed/executed in this pass; tool pin and owner-approved run are still required.
- Output log: none (no fabricated log).

## Tier 2 — Recipe Extractor

- Pipeline: ffprobe metadata → ffmpeg contact sheet → ffmpeg scene-cut timestamps → Recipe Card JSON + command ledger.
- Safety contract: allowlisted `ffprobe`/`ffmpeg`, argument arrays only, `shell:false`, bounded timeout, local input only, no URL fetch, append-only JSONL ledger.
- Reference set: 13 reference videos requested.
- Status: **BLOCKED** — the requested 13-reference set is not identified. Library inventory found four video files, but none is verified as that complete rights-cleared set. No file was selected as a substitute; no actual media-analysis output is claimed.
- Output log: none until all 13 references are supplied/available and a human confirms rights.

## Deterministic Academy checks

- Blueprint JSON shape and role/building mapping: CI validation.
- Registry candidate defaults: CI validation requires `owner_verified=false`, `pinned_ref='TBD'`, `license_checked_at IS NULL`, `enabled=false`.
- Recipe Card schema structure and compliance controls: CI validation.
- Media-based Academy scoring: **BLOCKED** until genuine Recipe Cards and evidence logs exist.

## Current CI evidence

- Atomic claim race proof: workflow run #18 on commit `6e67511f55ee12d97168d589db7a9052de1d4792` — PASS.
- Studio/Recipe Extractor Python suite: workflow run #264 on commit `c06159a8740e67a7f64e40cfaad832894060511c` — `80 passed, 1 warning`; mocked subprocess tests verify allowlist, `shell:false`, timeout and ledger behavior. This is not a real-media extraction proof.
- Build Verify: workflow run #349 on commit `6e67511f55ee12d97168d589db7a9052de1d4792` — PASS, including `npm test` and production build.
- Autopolis CI: workflow run #498 on commit `6e67511f55ee12d97168d589db7a9052de1d4792` — PASS.
- Provider Router: workflow run #258 on commit `a699a7de67a33118d63a6bbf4e9122a6abf748ba` — `73 passed, 1 warning`.

These logs validate code and deterministic fixtures only. Tier-1 gdtoolkit and Tier-2 13-video media proofs remain NOT RUN/BLOCKED as stated above.
