# Autopolis Studio Tech Radar

Status is evidence-driven. A tool is not marked Adopt because it appears in a plan or blueprint. Record exact version/ref, license, benchmark, owner, date and rollback before changing status.

## Workflow

1. Capture a candidate with source URL/ref, maintainer, current version, license text/hash, data handling and intended studio.
2. Classify: **Assess** (unknown), **Trial** (sandbox test), **Adopt** (verified for production), or **Hold** (blocked by license, quota, security or missing proof).
3. Run a reproducible benchmark in an isolated fixture; store command ledger, output hashes and failure log.
4. Require owner verification, pinned immutable ref, license check date, security review and human approval before registry activation.
5. Review monthly and on upstream release/license changes. Revert to Hold when a pin or license cannot be verified.

## Initial evidence state

| Candidate | Radar | Evidence / blocker |
|---|---|---|
| ffprobe + ffmpeg | Assess | Tier-2 local media analysis; 13 reference files are not available in the current Library search; no real contact-sheet/scene-cut proof logged. |
| gdtoolkit | Trial | Tier-1 fixture is staged; version pin and actual lint log are pending explicit install/run approval. |
| Godot headless | Assess | Game test/build candidate; engine version and deterministic fixture proof must be pinned. |
| LTX ZeroGPU | Hold | Provider remains disabled until license/quota review and real target-profile artifacts are verified. |
| Agnes Video 2.5 Flash | Trial | Explicit opt-in and API key required; current router limits it to 720p. |
| AI Video Studio | Assess | Provider path exists; profile output still requires artifact-level QC. |
| Blender MCP | Assess | Private isolated worker, pinned source and permissions review required; no deployment or 3D scene changes in this scope. |

## Entry template

- Candidate / studio:
- Source URL and immutable ref:
- Version / SHA:
- License and license checked at:
- Data sent / retention:
- Tool tier and command allowlist:
- Benchmark fixture and expected result:
- Evidence log / artifact hashes:
- Owner verification:
- Radar status and reviewer:
