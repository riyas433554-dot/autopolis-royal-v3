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

-- Seed initial curated sources across the city's production and engineering domains.
insert into public.resources
  (title, url, type, tags, added_by, category, subcategory, reference_kind, description, attribution, reference_status)
select source.title, source.url, 'reference', source.tags, 'Owner',
       source.category, source.subcategory, source.reference_kind,
       source.description, source.attribution, 'active'
from (values
  ('Film Vibes — cinematic shot references', 'https://filmvibes.io/', 'film-cinema', 'Film', 'website', 'Search film, commercial and music-video shots for visual research and moodboards', 'Film Vibes'),
  ('Flim.ai — searchable film stills and visual moodboards', 'https://flim.ai/', 'film-cinema', 'Film', 'website', 'Search cinematic stills by visual description, colour and mood; build reference boards', 'Flim'),
  ('Pinterest — visual discovery and moodboards', 'https://www.pinterest.com/', 'design-ui-ux', 'Visual discovery', 'website', 'Discover visual ideas and organize moodboards; verify rights before reusing any asset', 'Pinterest'),
  ('ShotDeck — searchable cinematic stills and clips', 'https://shotdeck.com/', 'film-cinema', 'Film', 'website', 'Search cinematic frames by composition, lighting, lens, location and mood', 'ShotDeck'),
  ('Godot Engine — official stable documentation', 'https://docs.godotengine.org/en/stable/', 'game-development', 'Godot', 'documentation', 'Official game engine manual, scripting, scenes, rendering, animation, export and platform guides', 'Godot Engine'),
  ('Blender — official user manual', 'https://docs.blender.org/manual/en/latest/', '3d-blender', 'Blender', 'documentation', 'Official Blender reference for modeling, geometry nodes, rigging, animation, rendering and compositing', 'Blender Foundation'),
  ('FFmpeg — official documentation', 'https://ffmpeg.org/documentation.html', 'vfx-cgi', 'FFmpeg', 'documentation', 'Official multimedia processing, codecs, filters, command-line and API documentation', 'FFmpeg Project'),
  ('Hugging Face — documentation', 'https://huggingface.co/docs', 'ai-ml', 'Models and datasets', 'documentation', 'Model hubs, datasets, transformers, inference and AI tooling documentation', 'Hugging Face'),
  ('PyTorch — official documentation', 'https://pytorch.org/docs/stable/index.html', 'ai-ml', 'Machine learning', 'documentation', 'Official tensor, model training, inference and deployment documentation', 'PyTorch'),
  ('Model Context Protocol — specification', 'https://modelcontextprotocol.io/specification/', 'assistant-agents', 'MCP', 'documentation', 'Protocol specification for connecting AI applications to tools and external context', 'Model Context Protocol'),
  ('LangGraph — agent orchestration documentation', 'https://docs.langchain.com/oss/python/langgraph/overview', 'assistant-agents', 'Agent orchestration', 'documentation', 'Graph-based agent orchestration, state, persistence, streaming and human-in-the-loop patterns', 'LangChain'),
  ('MDN Web Docs — web platform reference', 'https://developer.mozilla.org/en-US/', 'software-engineering', 'Web development', 'documentation', 'HTML, CSS, JavaScript, browser APIs and web platform guides', 'MDN'),
  ('GitHub Docs — repository and CI workflows', 'https://docs.github.com/', 'software-engineering', 'GitHub', 'documentation', 'Official guides for repositories, Actions, security, code review and collaboration', 'GitHub'),
  ('Supabase Docs — database, auth and storage', 'https://supabase.com/docs', 'systems-devops', 'Supabase', 'documentation', 'Official database, authentication, storage, edge functions and platform documentation', 'Supabase'),
  ('Docker Docs — containers and deployment', 'https://docs.docker.com/', 'systems-devops', 'Docker', 'documentation', 'Official container build, runtime, compose, networking and deployment guides', 'Docker'),
  ('OWASP Top 10 — application security', 'https://owasp.org/www-project-top-ten/', 'security', 'Application security', 'documentation', 'Security awareness reference for common web application risks and defensive controls', 'OWASP'),
  ('Audacity Manual — audio editing', 'https://manual.audacityteam.org/', 'audio-sfx-voice', 'Audacity', 'documentation', 'Audio editing, recording, effects, cleanup and export documentation', 'Audacity Team'),
  ('Khronos glTF — 3D asset format', 'https://www.khronos.org/gltf/', '3d-blender', 'glTF', 'documentation', 'Open standard for efficient runtime delivery of 3D scenes and models', 'Khronos Group'),
  ('OpenColorIO — colour management', 'https://opencolorio.org/', 'vfx-cgi', 'Colour management', 'documentation', 'Open-source colour management for visual effects and animation production', 'OpenColorIO')
) as source(title, url, category, subcategory, reference_kind, description, attribution)
where not exists (
  select 1 from public.resources existing where lower(existing.title) = lower(source.title)
);

update public.resources
set license = 'Non-commercial reference and education only; do not reuse hosted frames or clips in commercial deliverables without separate rights.'
where title = 'Film Vibes — cinematic shot references';

update public.resources
set license = 'Third-party content; check provider terms and obtain asset-specific rights before reuse.'
where title in (
  'Flim.ai — searchable film stills and visual moodboards',
  'Pinterest — visual discovery and moodboards',
  'ShotDeck — searchable cinematic stills and clips'
);
