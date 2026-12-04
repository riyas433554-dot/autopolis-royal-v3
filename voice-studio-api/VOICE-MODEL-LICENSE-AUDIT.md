# Voice model licensing audit (commercial use)

Audit date: 2026-12-04

## Findings

- Piper engine code is GPL-3.0-or-later. Keep the runtime as a separate service and review the GPL obligations for the service/container distribution independently of the voice-model license.
- Piper does not grant a blanket license to voice models. Each voice's training-data chain and its own model card must be checked. The upstream Piper licensing guide explicitly says model licensing and derivative-work status can be legally unsettled.
- Current configured model in this service is \`en_US-lessac-low\`. Its model card links the Edinburgh Blizzard 2013 dataset license, and the official Piper commercial-use allowlist does not list Lessac. Treat this configured model as NOT APPROVED for commercial output until its dataset license and rights chain are reviewed. The repository's MIT badge alone is not sufficient evidence for the ONNX weights or generated voice.
- Hindi \`hi_IN-pratham-medium\` and \`hi_IN-priyamvada-medium\` model cards identify CC BY-NC-SA 4.0 datasets. Do not use either for commercial outputs. The official commercial-use allowlist does not currently list a Hindi voice.
- Best-supported English candidate found: \`en_US-ljspeech-medium\`. Its official model card says it is trained from scratch on LJ Speech, with the dataset marked public domain; the Piper commercial-use list includes it. Preserve the model card and its source attribution/provenance with the model files. This is a candidate, not an automatic production switch: verify the exact downloaded model card/version and run quality tests before replacing the existing model.

## Production decision

1. Keep the existing model configured for compatibility until a deliberate model migration is tested.
2. Block commercial publishing when the selected voice is not on the approved allowlist.
3. Do not claim Hindi Piper commercial readiness. Use an independently licensed/commissioned Hindi voice or obtain written permission and legal review.
4. Keep model ID, source URL, model-card revision, dataset license, and approval status in the model registry.

## Sources

- Piper voice licensing: https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md
- Piper commercial-use allowlist: https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md
- Lessac model card: https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/lessac/low/MODEL_CARD
- LJSpeech model card: https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/ljspeech/medium/MODEL_CARD
- Hindi model cards: https://huggingface.co/rhasspy/piper-voices/tree/main/hi/hi_IN
