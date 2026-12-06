# Video Academy manual review packet

## Create a packet

Unzip the candidate's GitHub proof artifact into a directory. It must contain:

- `stages/04-generation/shot-NN/scene.py`
- `stages/04-generation/shot-NN/reference-steps/{base_colour,shading,lights,fog,post}.png`
- `stages/04-generation/shot-NN/review.json` from the independent LLM reviewer
- `stages/03-scene/shot-plan.json`
- `assets/polyhaven/asset-manifest.json` and the actual downloaded CC0 files
- `task-records.json` and `final-receipt.json`

Run:

```sh
python academy/video_academy_review.py create \
  --candidate-dir ./candidate-artifact \
  --output ./review-packet-candidate-01-shot-01 \
  --candidate-id candidate-01 \
  --shot-id shot-01
```

The packet copies the five actual stills, scene source, shot plan, LLM review logs, task/receipt records, CC0 assets and provenance. It computes SHA-256 for each asset and still. Missing licences, asset files, visual evidence, or placeholder geometry cause an automatic fail.

## Human review

Open the five PNGs in `candidate-stills/` and inspect them visually in Claude chat. Also inspect `scene-bundle/scene.py`, `scene-bundle/shot-plan.json`, and `provenance/asset-manifest.json`. Return a JSON response matching `rubric-template.json`: all nine category scores and evidence, issues, fixes, reviewer ID and pass/fail recommendation.

Save that response as `human-review-response.json`, then run:

```sh
python academy/video_academy_review.py record \
  --packet ./review-packet-candidate-01-shot-01 \
  --review-response ./human-review-response.json
```

Without an automated vision receipt, the result is `vision_blocked`, even if the human score is 83/100. To graduate, the automated evaluator must provide a separate receipt with provider, model, request ID, pass result and SHA-256 matches for all five images:

```sh
python academy/video_academy_review.py record \
  --packet ./review-packet-candidate-01-shot-01 \
  --review-response ./human-review-response.json \
  --vision-receipt ./automated-vision-receipt.json
```

The script never writes to Supabase or changes company placement. A review packet is evidence, not a graduation or hiring action.
