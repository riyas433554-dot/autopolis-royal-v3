-- Private owner-uploaded driving clips and character reference images for company media tasks.
-- Branch-only until reviewed and applied through the normal database migration process.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'autopolis-company-media',
  'autopolis-company-media',
  false,
  52428800,
  array['video/mp4','video/quicktime','video/webm','image/png','image/jpeg','image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 52428800,
  allowed_mime_types = excluded.allowed_mime_types;

-- No anon/authenticated bucket policies are created. API service-role code creates
-- short-lived signed upload/download URLs after owner and task/company checks.
