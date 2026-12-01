# Private company-task media uploads

The task runner now has a **Private Reference Media** control on company tasks. Select 1–10 video clips plus up to 5 images and upload them. The earliest uploaded video is treated as the driving clip; later clips are reference candidates. The UI uses the signed-upload endpoint; the file bytes go directly to the private Supabase Storage bucket.

## Limits

- Driving video: MP4, MOV or WebM; 50 MB maximum; up to 4.8 seconds for the bundled one-window recast.
- Reference images: PNG, JPEG or WebP; 10 MB each.
- Files are stored under a random upload UUID inside the exact company/task path.
- The bucket is private. No public URL or long-lived service-role key is sent to the browser.
- The owner must be signed in with the configured Autopolis owner account for upload grants.

## Agent workflow

1. Add a company task in City Operations → Tasks.
2. In the task runner, select 1 driving video and 1–5 reference images, then press **UPLOAD PRIVATE MEDIA**.
3. Run the task with the assigned company agent.
4. The agent calls `list_company_media`, uses upload timestamps/filenames to choose one driving video and one reference video/image, and uses only returned object paths.
5. The worker verifies the objects exist and belong to the same task/company, then requests 30-minute signed download URLs just-in-time.
6. A real worker must download the inputs, validate them, run the configured workflow, inspect the output and return a verified artifact receipt.

The bundled worker uses one reference only; if the reference is a video, it extracts a midpoint still. Other uploaded reference clips remain available for subsequent tasks. The upload control does not itself generate a video. If the worker does not advertise `genjutsu`, the action remains unavailable.

## API

Owner-authenticated `POST /api/company-media-upload` accepts:

```json
{
  "task_id": 123,
  "company_id": 4,
  "filename": "driving.mp4",
  "content_type": "video/mp4",
  "size_bytes": 1234567
}
```

It returns `bucket`, `path`, `token` and an absolute HTTPS `signed_url`. The task runner uploads directly with a PUT to that URL, adding the returned `token` query parameter only if it is not already present, and setting the file MIME plus `x-upsert: false`. No service-role key is sent to the browser.

Never put signed URLs/tokens in task descriptions, model prompts, logs, or public deliverables.
