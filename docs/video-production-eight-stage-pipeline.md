# Eight-stage video production pipeline

The production runner performs one draft-only end-to-end task: three distinct animated Blender shots, Piper narration, original procedural CC0-1.0 music/SFX, FFmpeg assembly, subtitles, QC, 16:9/9:16 exports, thumbnail and manifest. It never calls a publishing/upload API.

Output root: artifacts/video-production/
- stages/01-brief-reference-analyst/analysis.json
- stages/02-scriptwriter/script.json
- stages/03-storyboard/shot-plan.json
- stages/04-generation/shot-01..03/shot.mp4
- stages/05-audio/ narration.wav, music, SFX and subtitles.srt
- stages/06-editor/master-16x9.mp4
- stages/07-qc/qc-report.json
- publish-package/ exports, thumbnail and publish-manifest.json
- task-records.json and final-receipt.json
- anime-manual-gpu/handoff.json and task-records.json

Every stage records task ID, owner role, input, output path, QC and errors. The anime lane is honestly marked awaiting_manual_gpu until the Wan notebook returns an MP4 and receipt.

Install Blender, FFmpeg/ffprobe, Piper TTS and a Piper voice model. Run:
python scripts/video_production_pipeline.py --model /path/to/en_US-lessac-medium.onnx --output artifacts/video-production

The Actions workflow runs the same command and uploads the proof artifact. Publish mode is draft; actual upload is prohibited.
