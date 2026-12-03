-- Private owner-managed reference files for the Grand Library / Data Vault Store 1.
-- Keep fresh local migration chains bootstrappable; production already has this table from the base schema.
create table if not exists public.resources (
  id serial primary key,
  title text,
  url text default '',
  type text default 'reference',
  tags text default '',
  added_by text default 'Owner',
  created_at timestamptz default now()
);

alter table public.resources
  add column if not exists storage_path text,
  add column if not exists file_name text,
  add column if not exists mime_type text,
  add column if not exists size_bytes bigint;

alter table public.resources
  add column if not exists category text not null default 'general',
  add column if not exists subcategory text,
  add column if not exists description text,
  add column if not exists attribution text,
  add column if not exists license text,
  add column if not exists reference_kind text not null default 'other',
  add column if not exists version_label text,
  add column if not exists reference_status text not null default 'active';

alter table public.resources
  drop constraint if exists resources_category_check,
  add constraint resources_category_check check (category in (
    'film-cinema', 'game-development', 'ai-ml', 'assistant-agents',
    'vfx-cgi', '3d-blender', 'audio-sfx-voice', 'learning-research',
    'software-engineering', 'systems-devops', 'design-ui-ux',
    'animation', 'writing-story', 'business-company', 'security',
    'data-analytics', 'general'
  ));

alter table public.resources
  drop constraint if exists resources_reference_status_check,
  add constraint resources_reference_status_check check (reference_status in ('active', 'needs-review', 'archived'));

create index if not exists resources_category_status_idx
  on public.resources (category, reference_status, id desc);
create index if not exists resources_reference_tags_search_idx
  on public.resources using gin (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(subcategory, '') || ' ' || coalesce(description, '') || ' ' || coalesce(tags, '')));


create unique index if not exists resources_storage_path_unique
  on public.resources (storage_path)
  where storage_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'autopolis-reference-assets',
  'autopolis-reference-assets',
  false,
  104857600,
  null
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- No anon/authenticated storage.objects policies are added. Upload and signed-read
-- URLs are issued only by the server using the service-role client after owner auth.

-- Seed verified cinematic reference sources for the agent resource-search tool.
insert into public.resources (title, url, type, tags, added_by)
select source.title, source.url, 'reference', source.tags, 'Owner'
from (values
  ('Film Vibes — film, commercial and music-video shot references', 'https://filmvibes.io/', 'film, movie, shot reference, cinematography, commercial, music video, storyboard, moodboard'),
  ('Flim.ai (Film.AI) — searchable film stills and visual moodboards', 'https://flim.ai/', 'film, movie still, visual reference, cinematic, lighting, colour, storyboard, moodboard'),
  ('ShotDeck — searchable cinematic stills and clips', 'https://shotdeck.com/', 'film, movie, cinematic shot, camera, lens, composition, lighting, color palette, clip')
) as source(title, url, tags)
where not exists (select 1 from public.resources existing where lower(existing.title) = lower(source.title));

update public.resources set category = 'film-cinema', reference_kind = 'website', reference_status = 'active'
where title in (
  'Film Vibes — film, commercial and music-video shot references',
  'Flim.ai (Film.AI) — searchable film stills and visual moodboards',
  'ShotDeck — searchable cinematic stills and clips'
);
