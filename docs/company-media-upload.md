# Private company-task media uploads

The task runner now has a **Private Reference Media** control on queued tasks. Select one driving clip plus 1–5 character reference images and upload them. The UI uses the signed-upload endpoint; the file bytes go directly to the private Supabase Storage bucket.

## Limits

- Driving video: MP4, MOV or WebM; 50 MB maximum.
- Reference images: PNG, JPEG or WebP; 10 MB each.
- Files are stored under a random upload UUID inside the exact company/task path.
- The bucket is private. No public URL or long-lived service-role key is sent to the browser.
- The owner must be signed in with the configured Autopolis owner account for upload grants.

## Agent workflow

1. Add a company task in City Operations → Tasks.
2. In the task runner, select 1 driving video and 1–5 reference images, then press **UPLOAD PRIVATE MEDIA**.
3. Run the task with the assigned company agent.
4. The agent calls `list_company_media` and uses only the returned object paths.
5. The media dispatch verifies the objects exist and belong to the same task/company, then issues 30-minute signed download URLs to the worker.
6. A real worker must download the inputs, validate them, run the configured workflow, inspect the output and return a verified artifact receipt.

The upload control does not itself generate a video. If the worker does not advertise `genjutsu`, the action remains unavailable.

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

It returns `bucket`, `path`, `token` and `signed_url`. Upload with the Supabase client:

```ts
await supabase.storage.from(bucket).uploadToSignedUrl(path, token, file, {
  contentType: file.type,
  upsert: false
});
```

Never put signed URLs/tokens in task descriptions, model prompts, logs, or public deliverables.
