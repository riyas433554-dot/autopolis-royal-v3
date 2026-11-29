-- PROPOSAL ONLY. Do not apply without explicit owner approval.
-- Candidate rows are inert: disabled, unverified, unpinned and license-unchecked.
-- This is additive; it does not alter schema.sql, auth, API shapes, buildings or 3D metadata.

create table if not exists public.studio_tool_registry_candidates (
  id bigserial primary key,
  tool_key text not null unique,
  studio_key text not null check (studio_key in ('realism','animation','vfx','game_publisher','shared')),
  display_name text not null,
  purpose text not null,
  tool_tier integer not null check (tool_tier between 1 and 3),
  command_allowlist text[] not null default '{}',
  execution_mode text not null default 'subprocess_shell_false'
    check (execution_mode = 'subprocess_shell_false'),
  timeout_seconds integer not null default 30 check (timeout_seconds between 1 and 900),
  owner_verified boolean not null default false,
  pinned_ref text not null default 'TBD',
  license_checked_at timestamptz,
  enabled boolean not null default false check (enabled = false),
  evidence_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.studio_tool_registry_candidates enable row level security;
revoke all on public.studio_tool_registry_candidates from anon, authenticated;
grant select, insert, update, delete on public.studio_tool_registry_candidates to service_role;
grant usage, select on sequence public.studio_tool_registry_candidates_id_seq to service_role;

insert into public.studio_tool_registry_candidates
  (tool_key,studio_key,display_name,purpose,tool_tier,command_allowlist,owner_verified,pinned_ref,license_checked_at,enabled)
values
  ('gdtoolkit','game_publisher','GDScript static lint','Tier-1 deterministic GDScript fixture lint',1,array['gdlint'],false,'TBD',null,false),
  ('godot-headless','game_publisher','Godot headless checks','Tier-1/2 project import and deterministic test candidate',2,array['godot','--headless'],false,'TBD',null,false),
  ('ffprobe','shared','Media metadata probe','Tier-2 local source metadata only',2,array['ffprobe'],false,'TBD',null,false),
  ('ffmpeg-contact-sheet','realism','Contact sheet extractor','Tier-2 sampled frames for abstract analysis',2,array['ffmpeg'],false,'TBD',null,false),
  ('ffmpeg-scene-cuts','realism','Scene-cut detector','Tier-2 scene-change timestamps; no source expression copying',2,array['ffmpeg'],false,'TBD',null,false),
  ('recipe-extractor','shared','Recipe Card extractor','Tier-2 metadata, contact sheet, scene cuts and provenance ledger',2,array['ffprobe','ffmpeg'],false,'TBD',null,false),
  ('blender-mcp-private','vfx','Private Blender MCP worker','Tier-3 isolated 3D candidate; not enabled in this scope',3,array['blender'],false,'TBD',null,false)
on conflict (tool_key) do nothing;

comment on table public.studio_tool_registry_candidates is
  'Inert proposal-only candidates. No candidate is owner-verified, pinned, license-checked or enabled.';
