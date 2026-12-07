# GitHub Actions → Kaggle Kernel Automation

**Status: IMPLEMENTED ON FEATURE BRANCH; GPU EXECUTION NOT YET VERIFIED.**

## Implemented files
- `kaggle/video-company-p3/kernel-metadata.json`: private Python notebook, GPU + internet enabled, T4 machine shape. The workflow substitutes the authenticated Kaggle owner at runtime; no username is hard-coded.
- `kaggle/video-company-p3/autopolis_video_company.ipynb`: ComfyUI + Wan 2.1 T2V 1.3B fp16; one 49-frame 832×480 shot at 16 fps (~3.06 sec); FFmpeg Lanczos upscale to 1920×1080; ffprobe checks and `receipt.json`.
- `.github/workflows/kaggle-video-company.yml`: manual `workflow_dispatch` and agent-callable `repository_dispatch` event `kaggle-video-run`; installs Kaggle CLI 1.6.17; authenticates from `KAGGLE_USERNAME` + `KAGGLE_KEY`; pushes and polls the private kernel; downloads output; verifies MP4/receipt; uploads only MP4 + receipt on success.
- `.github/workflows/kaggle-video-kernel-validate.yml` and `tests/test_kaggle_video_kernel.py`: notebook syntax and contract checks on branch pushes / PRs.

## Triggering
- Manual initial run: Actions → **Kaggle Video Company P3** → Run workflow. Keep `confirm_gpu_run=true`.
- Agent trigger contract: send GitHub `repository_dispatch` with event type `kaggle-video-run`. The workflow receiver exists, but the Hermes/Vyom agent's outbound dispatch call is **not yet wired**. Until that integration exists, a human must start the first run from Actions.
- The Kaggle workflow does not run on every push or pull request. The separate validation workflow runs on code changes without consuming Kaggle GPU quota.

## Secrets
- Required repository Actions secrets: `KAGGLE_USERNAME`, `KAGGLE_KEY`.
- The workflow creates a temporary `~/.kaggle/kaggle.json` with mode 0600 and removes it at the end. Values are not printed, committed, or written into the notebook.
- Never put these values in repository variables, source files, issue comments, or logs.

## Output acceptance
The run is successful only if exactly one `anime-shot-1080p.mp4` and one `receipt.json` are downloaded, and independent ffprobe validation confirms H.264, 1920×1080, and 3–5 seconds. The receipt must report `status=passed`, matching dimensions, duration and codec. GitHub artifact: `kaggle-wan21-anime-p3`.

## Known limits / blockers
- Kaggle GPU queue, T4 availability, account eligibility, internet access, quotas and runtime limits are controlled by Kaggle. A successful kernel push does not guarantee GPU allocation.
- The notebook installs current ComfyUI from its main branch. Required node names are checked before submission, but the Wan graph has not yet been executed on a Kaggle GPU; runtime API/model compatibility remains an explicit verification gate.
- Wan weights are large; downloads and VRAM may exceed the free session's available capacity. The Kaggle kernel is capped at five hours; GitHub polling is capped at 320 minutes within the hosted runner's six-hour job ceiling and fails rather than substituting a CPU/static output.
- No user input image or Google Drive mount is required. This is text-to-video (T2V), not image-to-video (I2V).

**Official references:** Kaggle CLI install/version: https://pypi.org/project/kaggle/ · CLI docs: https://github.com/Kaggle/kaggle-cli · Kernel API docs: https://github.com/Kaggle/kaggle-cli/blob/main/docs/kernels.md
