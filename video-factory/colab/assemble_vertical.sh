#!/usr/bin/env bash
set -euo pipefail
# Usage: bash assemble_vertical.sh CLIP1 CLIP2 CLIP3 NARRATION.wav SUBTITLES.srt OUTPUT_DIR
if [[ $# -ne 6 ]]; then echo "Usage: $0 CLIP1 CLIP2 CLIP3 NARRATION.wav SUBTITLES.srt OUTPUT_DIR" >&2; exit 2; fi
C1="$1"; C2="$2"; C3="$3"; WAV="$4"; SRT="$5"; OUT="$6"
for f in "$C1" "$C2" "$C3" "$WAV" "$SRT"; do [[ -s "$f" ]] || { echo "Missing input: $f" >&2; exit 1; }; done
command -v ffmpeg >/dev/null; command -v ffprobe >/dev/null
mkdir -p "$OUT"
LIST="$OUT/clips.txt"; JOINED="$OUT/joined-video.mp4"; FINAL="$OUT/autopolis-anime-city-vertical.mp4"
printf "file '%s'\nfile '%s'\nfile '%s'\n" "$(realpath "$C1")" "$(realpath "$C2")" "$(realpath "$C3")" > "$LIST"
ffmpeg -y -hide_banner -loglevel error -f concat -safe 0 -i "$LIST" -c copy "$JOINED"
ffmpeg -y -hide_banner -loglevel error -i "$JOINED" -i "$WAV" \
  -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920, fps=24, subtitles='$SRT':force_style='FontName=DejaVu Sans,FontSize=18,Outline=2,Shadow=1,Alignment=2,MarginV=90'" \
  -map 0:v:0 -map 1:a:0 -c:v libx264 -preset veryfast -crf 19 -pix_fmt yuv420p \
  -c:a aac -b:a 192k -af apad -shortest -movflags +faststart "$FINAL"
python3 - "$FINAL" "$OUT/publish-manifest.json" "$C1" "$C2" "$C3" "$WAV" "$SRT" <<'PY'
import json, pathlib, subprocess, sys, datetime
video=pathlib.Path(sys.argv[1]); manifest_path=pathlib.Path(sys.argv[2])
probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(video)],text=True))
v=next(s for s in probe['streams'] if s['codec_type']=='video'); a=next(s for s in probe['streams'] if s['codec_type']=='audio')
duration=float(probe['format']['duration'])
assert (v['width'],v['height'])==(1080,1920), f"bad dimensions: {v['width']}x{v['height']}"
assert 15 <= duration <= 20, f"duration must be 15-20s, got {duration}"
assert v['codec_name']=='h264' and a['codec_name']=='aac'
files=[pathlib.Path(x) for x in sys.argv[3:]]
data={'status':'draft_ready','public_upload':False,'auto_publish':False,'video_file':str(video.resolve()),'bytes':video.stat().st_size,'resolution':'1080x1920','duration_seconds':duration,'video_codec':'h264','audio_codec':'aac','inputs':[{'path':str(p.resolve()),'bytes':p.stat().st_size} for p in files],'ffprobe':probe,'created_at_utc':datetime.datetime.now(datetime.timezone.utc).isoformat()}
manifest_path.write_text(json.dumps(data,indent=2))
print(json.dumps({k:data[k] for k in ['status','video_file','bytes','resolution','duration_seconds','video_codec','audio_codec']},indent=2))
PY
echo "Draft package: $OUT"
