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
- Status: **BLOCKED** — the 13 source files were not present in the current conversation or Library search. No source files were invented and no actual media-analysis output is claimed.
- Output log: none until all 13 references are supplied/available and a human confirms rights.

## Deterministic Academy checks

- Blueprint JSON shape and role/building mapping: CI validation.
- Registry candidate defaults: CI validation requires `owner_verified=false`, `pinned_ref='TBD'`, `license_checked_at IS NULL`, `enabled=false`.
- Recipe Card schema structure and compliance controls: CI validation.
- Media-based Academy scoring: **BLOCKED** until genuine Recipe Cards and evidence logs exist.
