# Tonight video workflow (manual Colab)

Open [Autopolis_Wan21_Colab_v2.ipynb](Autopolis_Wan21_Colab_v2.ipynb) in Google Colab. The first markdown cell contains the five run steps. Choose a T4 GPU if available and use **Runtime → Run all**. The notebook checkpoints three Wan 2.1 T2V 1.3B clips to Google Drive, upscales with Real-ESRGAN, generates Piper narration, burns subtitles with FFmpeg, verifies a 1080x1920 H.264/AAC export of 15–20 seconds, and writes a publish manifest. It does not upload or publish.

## Manual assembly alternative

```bash
bash assemble_vertical.sh clip_01_1080x1920.mp4 clip_02_1080x1920.mp4 clip_03_1080x1920.mp4 narration.wav subtitles.srt ./publish-package
```

The script requires FFmpeg, ffprobe, and Python 3. It validates the final dimensions, duration, and codecs before writing `publish-manifest.json`.

## Limits

Colab free GPU availability/session duration is not guaranteed. Wan 2.1 1.3B at vertical 480x832 for 81 frames × 3, plus Real-ESRGAN, can exceed a free session. Completed clip outputs are saved to Drive and reused on rerun. If Colab disconnects, rerun the notebook; it skips clips and upscale outputs already saved. This is a user-run manual workflow, not an autonomous city-agent render.
