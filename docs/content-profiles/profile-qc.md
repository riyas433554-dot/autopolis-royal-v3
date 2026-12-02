# Profile-specific QC checklist

Every runtime recipe must also carry `agent_id` and `model_route`; the assigned creator agent cannot be its own QC reviewer. The technical analyzer is shared, but a draft cannot pass until its own profile-specific visual checklist is reviewed. The renderer/agent cannot self-certify this: the candidate must include `profileQc.reviewedBy` and a valid `profileQc.reviewedAt`, plus every required boolean below set to true.

| Profile | Required visual QC |
|---|---|
| Anime-cinematic scenic | `noDialogue`, `musicDrivenMotion`, `portalReflectionShot` |
| Epic creature scale | `scaleContrast`, `lowAngleWide` |
| Cute cartoon comedy | `punchlineBeat`, `reactionShot` |
| Cartoon music/education | `lyricsCaptionSync`, `pronunciationReviewed`, `loopableEnding` |
| Anime school/slice-of-life | `characterContinuity`, `emotionalBeat`, `twistBeat` |
| Live-action cinematic | `characterBible`, `locationBible`, `shotContinuity`, `tierLabelHonest` |
| Casual home-video realism | `handheldLook`, `naturalLight`, `realisticAiDisclosure` |
| Desi remix comedy | `originalCharacters`, `desiSetting`, `comicReversal` |
| Game-feel/car speed | `driftMotion`, `fovWarp`, and either verified Godot output or `animaticLabeled` |
| VFX trick | `trackingVerified`, `occlusionVerified`, `cleanPlate` |
| Typographic explainer | `citationVisible`, `largeContrastType`, `ctaPresent` |
| Talking-head + inserts | `consentVerified`, `insertsRelevant`, `speakerContinuity` |

These checks are human/reviewer attestations, not computer vision proofs. If no reviewer has inspected the actual rendered media, leave the values absent/false and the gate rejects. Compliance checks (likeness, IP, music rights, AI disclosure) remain separate.