-- Private owner-managed reference files for the Grand Library / Data Vault Store 1.
alter table public.resources
  add column if not exists storage_path text,
  add column if not exists file_name text,
  add column if not exists mime_type text,
  add column if not exists size_bytes bigint;

create unique index if not exists resources_storage_path_unique
  on public.resources (storage_path)
  where storage_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'autopolis-reference-assets',
  'autopolis-reference-assets',
  false,
  104857600,
  array[
    'image/*', 'video/*', 'audio/*',
    'application/pdf', 'application/zip', 'application/x-zip-compressed',
    'application/json', 'text/plain', 'text/markdown', 'application/octet-stream'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- No anon/authenticated storage.objects policies are added. Upload and signed-read
-- URLs are issued only by the server using the service-role client after owner auth.
