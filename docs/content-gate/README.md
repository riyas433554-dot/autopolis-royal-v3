# Content Gate + Diversity Gate

This is a fail-closed contract. Technical MP4 QC alone is never sufficient.

## Required analysis payload
The renderer/analysis stage must supply measured evidence (not agent self-attestation):
- duration, aspect ratio, scene count, per-scene start/end and shot lengths
- text-only frame percentage
- frame-difference/motion score and frozen-frame duration
- black-frame percentage, audio RMS/LUFS and silence ratio
- hook visual present in first 2 seconds
- caption readability, contrast and safe-area result
- scene/keyframe perceptual hashes and normalized color histograms
- title, description, script, captions, profile/template/seed
- compliance flags: real-person likeness, copyrighted IP, music rights, realistic-AI disclosure, metadata uniqueness

Scene detection, pHash and histogram extraction must be performed by the media analyzer (FFmpeg/OpenCV or equivalent). The Node gate compares the measured values; it does not pretend to extract pixels from an MP4.

## Gate rules
- 9:16 for reels; profile duration/scene minimums.
- At least 4 distinct scenes by default; text-only frames <30%; motion score above threshold.
- Reject silent, frozen, black or text-card slideshow videos.
- Audio non-silent and loudness in configurable safe band.
- Captions must pass readability and safe-area checks; hook must be visual within 0–2 s.
- Compare candidate to last 20 videos: pHash, color histogram, shot-length distribution, script/caption n-grams and title similarity.
- Reject profile+template repetition inside 7 days.
- Reject any compliance failure or missing evidence.
- Record every metric, threshold, reject reason and compared video IDs in a JSON gate log.

## Negative tests
The tests in `api/__tests__/content-gate.test.js` cover text-card slideshow, duplicate, silent, frozen, black video and profile/template repeat. These are synthetic metric fixtures, not real MP4 integration runs. A real pipeline must produce a separate FFmpeg/OpenCV analyzer log and 8-frame contact sheet for each draft.
