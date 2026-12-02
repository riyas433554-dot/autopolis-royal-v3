-- Persist the exact publish destination and visual reference on queued video tasks
-- so the autonomous task runner can execute them without a manual run request.
alter table public.tasks
  add column if not exists youtube_account_id text,
  add column if not exists reference_url text;

create index if not exists tasks_video_settings_ready_idx
  on public.tasks(status, deliverable_type, company_id)
  where status = 'queued' and deliverable_type in ('video', 'reel', 'anime', 'movie');
