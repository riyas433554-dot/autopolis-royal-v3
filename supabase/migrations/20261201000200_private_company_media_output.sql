-- Private verified MP4 outputs from the isolated company media worker.
-- Branch-only migration; apply only after review and explicit deployment approval.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'autopolis-company-media-output',
  'autopolis-company-media-output',
  false,
  104857600,
  array['video/mp4']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 52428800,
  allowed_mime_types = excluded.allowed_mime_types;

-- No public bucket policies. Only service-role code issues short-lived signed URLs.
