-- Bind every render to the exact YouTube channel selected for its task.
-- Never infer a destination channel from the first connected account.
alter table public.video_render_jobs
  add column if not exists youtube_account_id text,
  add column if not exists reference_url text;

create index if not exists video_render_jobs_youtube_account_idx
  on public.video_render_jobs(youtube_account_id)
  where youtube_account_id is not null;
