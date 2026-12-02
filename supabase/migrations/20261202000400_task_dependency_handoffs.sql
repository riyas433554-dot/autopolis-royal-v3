-- Company handoff dependencies: additive draft migration.
-- Apply only after review/approval; this file has NOT been run against Supabase.
create table if not exists public.task_dependencies (
  id bigserial primary key,
  task_id integer not null references public.tasks(id) on delete cascade,
  depends_on_task_id integer not null references public.tasks(id) on delete cascade,
  handoff_status text not null default 'pending'
    check (handoff_status in ('pending','submitted','accepted','rejected','stale')),
  artifact_uri text,
  artifact_sha256 text,
  artifact_version integer,
  spec_version text,
  acceptance_criteria jsonb not null default '[]'::jsonb,
  qc_evidence jsonb not null default '{}'::jsonb,
  submitted_at timestamptz,
  accepted_at timestamptz,
  accepted_by text,
  rejection_reason text,
  created_at timestamptz not null default now(),
  check (task_id <> depends_on_task_id),
  check (artifact_version is null or artifact_version > 0),
  check (jsonb_typeof(acceptance_criteria) = 'array'),
  check (jsonb_typeof(qc_evidence) = 'object'),
  check (handoff_status not in ('submitted','accepted') or
    (artifact_uri like 'https://%' and artifact_sha256 ~ '^[a-fA-F0-9]{64}
);

create index if not exists task_dependencies_downstream_idx
  on public.task_dependencies(task_id, handoff_status);
create index if not exists task_dependencies_upstream_idx
  on public.task_dependencies(depends_on_task_id);

alter table public.task_dependencies enable row level security;
revoke all on public.task_dependencies from public, anon, authenticated;
grant select, insert, update, delete on public.task_dependencies to service_role;
grant usage, select on sequence public.task_dependencies_id_seq to service_role;
 and
     artifact_version > 0 and coalesce(length(trim(spec_version)), 0) > 0)),
  check (handoff_status <> 'accepted' or (accepted_at is not null and coalesce(length(trim(accepted_by)), 0) > 0)),
  unique (task_id, depends_on_task_id)
);

create index if not exists task_dependencies_downstream_idx
  on public.task_dependencies(task_id, handoff_status);
create index if not exists task_dependencies_upstream_idx
  on public.task_dependencies(depends_on_task_id);

alter table public.task_dependencies enable row level security;
revoke all on public.task_dependencies from public, anon, authenticated;
grant select, insert, update, delete on public.task_dependencies to service_role;
grant usage, select on sequence public.task_dependencies_id_seq to service_role;


-- Authenticated company reviewers: receiver acceptance and QC evidence are tied to Supabase Auth users.
create table if not exists public.company_handoff_reviewers (
  id bigserial primary key,
  company_id integer not null references public.companies(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('receiver','qc')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, auth_user_id, role)
);

create index if not exists company_handoff_reviewers_user_idx
  on public.company_handoff_reviewers(auth_user_id, role, is_active);

alter table public.company_handoff_reviewers enable row level security;
revoke all on public.company_handoff_reviewers from public, anon, authenticated;
grant select, insert, update, delete on public.company_handoff_reviewers to service_role;
grant usage, select on sequence public.company_handoff_reviewers_id_seq to service_role;
