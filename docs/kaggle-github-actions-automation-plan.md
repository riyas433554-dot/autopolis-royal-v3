# GitHub Actions → Kaggle Kernel Automation Plan

**Status: DESIGN ONLY.** No Kaggle kernel was pushed or run for this change.

## Flow
1. A Video Company task creates a notebook/script plus kernel-metadata.json on a feature branch.
2. A GitHub Actions workflow starts only through explicit workflow_dispatch (or a later approved gate); never on every push.
3. Runner checks out the exact commit, installs the official Kaggle CLI, validates metadata and confirms the target kernel slug.
4. Authenticate from a GitHub Actions secret, then run:
   kaggle kernels push -p <folder> --timeout <seconds> --accelerator NvidiaTeslaT4
   Important: kernels push uploads a version and starts execution unless --no-run is supplied.
5. Poll: kaggle kernels status <owner>/<slug>. Collect logs with kaggle kernels logs <owner>/<slug>.
6. Download outputs with kaggle kernels output <owner>/<slug> -p artifacts.
7. Validate MP4/WAV/receipt with ffprobe; upload only deliverables as a GitHub Actions artifact. Record commit SHA, kernel URL, status, artifact sizes and stream metadata.

## Required secrets
**Preferred current auth:** KAGGLE_API_TOKEN — create an API token in Kaggle account settings and store it as a GitHub repository or environment secret. Never print, echo, embed in notebook source or upload it as an artifact.

**Legacy alternative only if token auth is unavailable:** KAGGLE_USERNAME and KAGGLE_KEY. Do not store both auth methods unless needed. Prefer an environment-scoped secret and restrict which workflow/ref can access it. Rotate/revoke if exposed. Kaggle also supports ~/.kaggle/kaggle.json; in Actions it must be created from secrets with restrictive permissions and deleted after use.

## Kernel folder contract
The folder passed to kaggle kernels push -p must contain:
- Notebook/script named by metadata.
- kernel-metadata.json with owner/kernel slug, title, language, kernel type, code file and required data/model sources.
- Pinned dependency installation steps; do not assume ComfyUI, FFmpeg or model weights are preinstalled.

Example metadata (replace placeholders with the real account and slug):
    {
      "id": "KAGGLE_OWNER/autopolis-video-company-p3",
      "title": "Autopolis Video Company P3",
      "code_file": "autopolis_video_company.ipynb",
      "language": "python",
      "kernel_type": "notebook",
      "is_private": true,
      "enable_gpu": true,
      "enable_internet": true
    }

## Proposed workflow skeleton — not committed/enabled
    name: Kaggle video job
    on:
      workflow_dispatch:
        inputs:
          kernel_path:
            description: Folder containing notebook and kernel-metadata.json
            required: true
            default: kaggle/video-company-p3
    permissions:
      contents: read
    jobs:
      push-and-collect:
        runs-on: ubuntu-latest
        steps:
          - uses: actions/checkout@v4
          - uses: actions/setup-python@v5
            with:
              python-version: "3.11"
          - run: python -m pip install --upgrade kaggle
          - name: Push and run
            env:
              KAGGLE_API_TOKEN: ${{ secrets.KAGGLE_API_TOKEN }}
            run: |
              test -n "$KAGGLE_API_TOKEN"
              kaggle kernels push -p "${{ inputs.kernel_path }}" --timeout 21600 --accelerator NvidiaTeslaT4
          - name: Collect
            env:
              KAGGLE_API_TOKEN: ${{ secrets.KAGGLE_API_TOKEN }}
            run: |
              kaggle kernels status KAGGLE_OWNER/autopolis-video-company-p3
              kaggle kernels logs KAGGLE_OWNER/autopolis-video-company-p3
              mkdir -p artifacts
              kaggle kernels output KAGGLE_OWNER/autopolis-video-company-p3 -p artifacts
          - uses: actions/upload-artifact@v4
            if: success()
            with:
              name: kaggle-video-evidence
              path: artifacts/
              if-no-files-found: error

## Risks and controls
- GPU entitlement, accelerator availability, internet and account quotas are controlled by Kaggle; successful API push does not guarantee GPU allocation.
- CLI evolves: pin a tested CLI version and validate accelerator names, metadata fields and status output before enabling.
- A normal push is a remote execution action. Keep behind manual dispatch; use --no-run for upload-only validation.
- Do not put Google Drive OAuth/service-account keys in notebook cells. Prefer Kaggle kernel output, then Actions artifact. Design Drive delivery separately if later required.
- Bound polling, avoid repeated pushes, preserve logs on failure, and never report success without an MP4 + receipt passing ffprobe.

## Enablement checklist
1. User creates a Kaggle API token and adds KAGGLE_API_TOKEN to the selected GitHub Actions environment.
2. User creates/claims the Kaggle kernel slug and confirms GPU/internet access.
3. Validate metadata with a no-run push; inspect the kernel page and version.
4. Only after explicit approval, dispatch one real GPU run and inspect logs, status, outputs and ffprobe receipt.
5. Add concurrency protection and bounded retry policy before autonomous dispatch.

**No automation was triggered as part of this plan.**

## Official references
- Kaggle CLI kernels command reference: https://github.com/Kaggle/kaggle-cli/blob/main/docs/kernels.md
- Kaggle CLI authentication reference: https://github.com/Kaggle/kaggle-cli/blob/main/skills/references/auth.md
- Kaggle public API and authentication overview: https://www.kaggle.com/docs/api
