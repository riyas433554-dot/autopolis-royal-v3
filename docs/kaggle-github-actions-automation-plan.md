# GitHub Actions → Kaggle Kernel Automation (one-page plan)

**Status: DESIGN ONLY — no Kaggle push or execution has been triggered.**

## Flow
1. Video Company prepares a notebook/script and kernel-metadata.json in a dedicated folder on a feature branch.
2. A dedicated GitHub Actions workflow is manual-only (workflow_dispatch). No push trigger.
3. Runner checks out the exact commit, installs a pinned Kaggle CLI version, validates the metadata and kernel slug.
4. Authenticate from a GitHub Actions secret, then run:
   kaggle kernels push -p <folder> --timeout 21600 --accelerator NvidiaTeslaT4
   A normal push creates/updates a kernel version **and starts the run**. Use --no-run for upload-only validation.
5. Poll kaggle kernels status <owner>/<slug> with a bounded timeout; collect kaggle kernels logs <owner>/<slug>.
6. Download outputs with kaggle kernels output <owner>/<slug> -p artifacts. Validate MP4/WAV/receipt with ffprobe and upload only deliverables as a GitHub artifact.

## Secrets
- **Preferred:** KAGGLE_API_TOKEN — create an API token in Kaggle account settings; save it as a GitHub Actions environment/repository secret.
- **Legacy fallback only:** KAGGLE_USERNAME and KAGGLE_KEY.
- Never print, echo, commit, place in notebook cells or upload credentials. Scope secrets to the manual workflow/environment; rotate if exposed. Kaggle CLI also supports ~/.kaggle/kaggle.json, but Actions should materialize it only from secrets with restrictive permissions and delete it after use.

## Kernel folder
Must contain the notebook/script referenced by kernel-metadata.json. Metadata identifies owner/slug, title, language, kernel type and code filename; it also declares GPU/internet requirements and any data sources. Pin dependencies and validate metadata before push.

Example metadata values (replace placeholders):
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

## Minimal workflow skeleton (proposal only)
    on:
      workflow_dispatch:
    jobs:
      push-and-collect:
        runs-on: ubuntu-latest
        steps:
          - uses: actions/checkout@v4
          - uses: actions/setup-python@v5
            with:
              python-version: "3.11"
          - run: python -m pip install "kaggle==<tested-version>"
          - name: Push and run
            env:
              KAGGLE_API_TOKEN: ${{ secrets.KAGGLE_API_TOKEN }}
            run: |
              test -n "$KAGGLE_API_TOKEN"
              kaggle kernels push -p kaggle/video-company-p3 --timeout 21600 --accelerator NvidiaTeslaT4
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

## Risks / enablement
GPU entitlement, accelerator availability, internet and quotas are Kaggle-controlled; push success does not guarantee a GPU allocation. Bound polling, avoid duplicate pushes, preserve failure logs, and never mark a job complete without a verified MP4 + receipt. Keep the workflow manual until one run passes. User must create the token, set the secret, claim the kernel slug and confirm GPU/internet access. First use --no-run to validate upload; only after explicit approval dispatch one real run. Do not put Drive OAuth credentials in the notebook; retrieve Kaggle kernel output to Actions artifacts first.

**Official references:** Kaggle CLI kernels: https://github.com/Kaggle/kaggle-cli/blob/main/docs/kernels.md · Auth: https://github.com/Kaggle/kaggle-cli/blob/main/skills/references/auth.md · API overview: https://www.kaggle.com/docs/api
