# Kaggle Wan 2.1 P3 operations

## Safe execution policy

- The Kaggle GPU workflow is **manual-dispatch only**. It must not run on push, pull request, repository dispatch, or workflow-call events.
- Start it only from GitHub Actions → **Kaggle Video Company P3** → Run workflow, with `confirm_gpu_run=true`.
- The GitHub Actions job has a hard 30-minute timeout. The Kaggle status poll has a 26-minute step timeout and a 25-minute internal deadline; it checks every 45 seconds and prints every observed state.
- Terminal Kaggle states are handled explicitly: `complete` proceeds to output download and independent MP4/receipt verification; `error` and `cancelAcknowledged` fail immediately with diagnostics.
- On polling timeout, the workflow fails and writes `BLOCKED: kaggle GPU not available / kernel stuck` to the status log. It does not automatically retry. Inspect the diagnostic artifact before any new manual run.
- The failure artifact contains the status history and, when available, Kaggle kernel logs. Do not expose credentials in logs or artifacts.

## Notebook configuration and VRAM

`kernel-metadata.json` requests:
- `enable_gpu: true`
- `enable_internet: true`
- `machine_shape: NvidiaTeslaT4`

This is the notebook's requested accelerator setting, not proof that Kaggle actually allocated a GPU. The notebook checks `torch.cuda.is_available()` and prints the actual GPU name and VRAM before downloading models. It uses Wan 2.1 T2V 1.3B fp16, an FP8 UMT5 XXL text encoder, and ComfyUI `--lowvram --force-fp16`. The weights alone do not determine peak VRAM: activations, encoder, VAE, ComfyUI and offloading overhead matter. Treat one T4-class GPU as **unverified / tight**, not guaranteed sufficient. Confirm the printed VRAM and complete generation before calling this proven.

## Secrets

The current workflow reads only these repository Actions secrets:
- `KAGGLE_USERNAME` — authenticated Kaggle owner used to form the kernel ID.
- `KAGGLE_API_TOKEN` — Kaggle API access token, written temporarily to the runner's `~/.kaggle/access_token` and removed in an `always()` cleanup step.

Never put secret values in source, notebook metadata, logs, artifacts, or this document. The PR's original description mentioned the legacy `KAGGLE_KEY`; that is not used by the current workflow.

## Kaggle GPU quota (provider-published information)

Kaggle's GPU tips page states a baseline of up to **30 GPU hours per week**, with the possibility of more depending on demand and resources. Kaggle's floating-quota announcement says the weekly reset is **Saturday at 00:00 UTC** and the amount can vary week to week. The user's exact remaining quota is account-specific and must be checked in Kaggle's account/quota UI; this workflow does not query or know it.

Sources:
- https://www.kaggle.com/page/GPU-tips-and-tricks
- https://www.kaggle.com/discussions/product-feedback/173129
- https://www.kaggle.com/docs/notebooks

## Fallback

If Kaggle queues for too long, does not allocate a GPU, or repeatedly fails, stop spending Kaggle quota. The fallback route is the **manual Colab Wan 2.1 notebook**. No automatic Kaggle retry and no public upload are part of this P3 fallback.
