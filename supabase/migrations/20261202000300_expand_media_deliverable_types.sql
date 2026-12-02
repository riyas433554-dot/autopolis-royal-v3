-- Allow media task types that have preview-only acceptance gates.
alter table public.tasks
  drop constraint if exists tasks_deliverable_type_check;

alter table public.tasks
  add constraint tasks_deliverable_type_check
  check (deliverable_type = any (array[
    'app'::text, 'website'::text, 'automation'::text, 'game'::text, 'ad'::text,
    'video'::text, 'reel'::text, 'anime'::text, 'movie'::text, 'proposal'::text,
    'report'::text, 'design'::text, 'code'::text, 'other'::text, 'audio'::text,
    'blender'::text, 'vfx'::text, 'cgi'::text, '3d'::text
  ]));
