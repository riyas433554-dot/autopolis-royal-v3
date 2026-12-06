# Video Academy — production track

## Graduation standard
A learner must submit a reference-derived 480p still, a reproducible Blender scene bundle, three review iterations at most, all intermediate stills and review logs, and an independent score of at least 70/100. Enrollment is not qualification. Only graduates may be placed in companies.

## Skill packs

### 1. Reference analysis
Deliver `reference-breakdown.json`: subject, genre, palette, contrast, light direction/quality, lens cues, camera height/angle, framing, depth layers, material cues, atmosphere, motion intent, and explicit unknowns. Never invent details absent from the reference.

### 2. Scene build sequence
The reproducible sequence is: **blockout → base colour → shading → lights → fog → post**. The blockout is a temporary planning artifact only; it cannot appear in the exam submission. Save a still after every stage and preserve the same camera for meaningful comparison.

### 3. Camera and composition
- Wide: 18–28 mm equivalent, establish geography and scale.
- Medium: 35–55 mm, balance subject and environment.
- Close: 70–105 mm, isolate expression/material detail.
- Angles: eye-level for neutral perspective; low-angle for scale/power; high-angle for spatial relationships; dutch angle only with motivated tension.
- Compose with subject hierarchy, leading lines, negative space, foreground/midground/background separation, horizon placement and safe crop margins. Lens numbers are starting points; sensor size and camera distance affect perspective.

### 4. Materials and shading
Use Principled BSDF with physically plausible roughness/metallic values; separate material zones; use real texture maps (base colour, roughness, normal, displacement where justified). Avoid generic flat diffuse surfaces and repeated unmodified materials.

### 5. Lighting
Use motivated key/fill/rim or practical sources; record direction, size, energy and color temperature intent. Preserve readable shadow detail and highlight headroom. Add a warm sun disk/light only when supported by the reference.

### 6. Volumetric fog
Prefer world volume or a bounded low-density volume with correct scale. Use density starting range 0.003–0.015 and tune to scene units. Fog must reveal depth/light shafts without washing out the subject. Translucent rectangles/planes used as fake fog fail the rubric.

### 7. Post and editing
FFmpeg post may apply restrained glow, grain and grade; compare before/after and avoid clipping. Pacing reference target: average shot duration 1.6–10 seconds; plan 6–8 shots for an 18-second video, with deliberate variation rather than identical cuts. Use motion continuity, motivated transitions, audio beats and readable holds.

### 8. QC rubric (100 points)
Composition 15; lighting 15; materials/shading 15; colour 10; fog/depth 10; camera/lens 10; reference fidelity 10; asset authenticity/no placeholders 10; technical render reproducibility 5. Pass >=70. Any placeholder/blockout geometry, missing source/rights metadata, or missing visual evidence is an automatic fail regardless of numeric score. Missing CC0 licence evidence or asset-file provenance is also an automatic fail.

## Practical exam
1. Candidate receives one reference still and a shot brief.
2. Candidate submits `scene.py`, `shot-plan.json`, and 480p stills for base colour, shading, lights, fog and post.
3. Reviewer inspects the actual still image (not just logs or textual descriptions), writes a rubric with per-category evidence, score, issues and pass/fail.
4. Up to three fix/review loops. Save `loop-1/still.png`, `loop-1/review.json` etc. Final package includes every still and review.
5. Reviewer must be independent from the candidate's submission model/provider, using the separate Academy evaluator configuration and no evaluator failover.
6. Human review is recorded separately from automated vision. If the evaluator cannot receive image input, mark `vision_blocked`; a human score alone must never set `passed=true` or graduate the candidate. Graduation requires both an independent human score of at least 70/100 and a matching automated vision-pass receipt for all five stills.

## CC0 asset workflow
Use Poly Haven and ambientCG assets only after checking the asset page and licence metadata. Store source URL, asset ID, licence, download timestamp and SHA-256 alongside each file. Do not use placeholder cubes as final exam assets. The Blender helper can append .blend objects or pack downloaded texture images; it does not silently download unknown assets or infer a licence.

## Provider vision capability audit — current router
The inspected PR #106 router is OpenAI-compatible and forwards message arrays, but its `responseText` only extracts text. It has no image attachment preparation, vision capability metadata, image URL/data validation, or model-specific vision routing. Its configured custom/NVIDIA providers are not inherently proof of vision support. The current registry excludes quota-limited/free models. Therefore no free vision provider is verified from this code. **Blocker:** image-capable free provider and image payload contract must be explicitly added and tested before any automated visual review can pass.
