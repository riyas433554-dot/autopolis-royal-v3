-- Autopolis 2,000-agent workforce: 37 companies x 40 seats + 520 Academy reserve.
-- Safe transactional one-time reconciliation. Preflight rejects a stale or already-transitioned baseline. Preserve legacy companies and agent identities; no deletes.
begin;

create table if not exists public.company_fleet_roster (
  company_id integer primary key references public.companies(id) on delete restrict,
  included boolean not null,
  target_agents integer not null default 0 check (target_agents >= 0),
  target_production integer not null default 0 check (target_production >= 0),
  target_specialists integer not null default 0 check (target_specialists >= 0),
  review_status text not null check (review_status in ('not_reviewed','reviewed_with_gaps','ready','out_of_scope_preserved')),
  review jsonb not null default '{}'::jsonb,
  reviewed_at timestamptz,
  updated_at timestamptz not null default now(),
  check (target_agents = target_production + target_specialists)
);

insert into public.company_fleet_roster(company_id,included,target_agents,target_production,target_specialists,review_status,review,reviewed_at)
select c.id,
       c.id between 1 and 37,
       case when c.id between 1 and 37 then 40 else 0 end,
       case when c.id between 1 and 37 then 10 else 0 end,
       case when c.id between 1 and 37 then 30 else 0 end,
       case when c.id between 1 and 37 then 'reviewed_with_gaps' else 'out_of_scope_preserved' end,
       jsonb_build_object(
         'audit_date','2026-11-29',
         'canonical_company_id',c.id between 1 and 37,
         'active_members',coalesce(m.active_count,0),
         'task_count',coalesce(t.task_count,0),
         'done_count',coalesce(t.done_count,0),
         'error_count',coalesce(t.error_count,0),
         'readiness','not_ready',
         'gap_summary',case
           when c.id between 1 and 17 then 'Existing single-worker coverage and historical private drafts/errors reviewed; tool-backed build/render/test evidence is missing or incomplete. Keep previous tasks and member history.'
           when c.id between 18 and 37 then 'No active company members and no tasks found. Needs launch backlog, role-specific tools, acceptance tests and private deliverable verification before ready.'
           else 'Extra legacy company record outside canonical 37-company fleet; preserved, not deleted or staffed by this target.'
         end
       ),
       case when c.id between 1 and 37 then now() else null end
from public.companies c
left join lateral (
  select count(*)::integer active_count from public.company_members cm
  where cm.company_id=c.id and cm.is_active=true
) m on true
left join lateral (
  select count(*)::integer task_count,
         count(*) filter(where x.status='done')::integer done_count,
         count(*) filter(where x.status in ('error','failed'))::integer error_count
  from public.tasks x where x.company_id=c.id
) t on true
on conflict(company_id) do update set
  included=excluded.included,
  target_agents=excluded.target_agents,
  target_production=excluded.target_production,
  target_specialists=excluded.target_specialists,
  review_status=case when company_fleet_roster.review_status='ready' then 'ready' else excluded.review_status end,
  review=company_fleet_roster.review || excluded.review,
  reviewed_at=coalesce(company_fleet_roster.reviewed_at,excluded.reviewed_at),
  updated_at=now();

alter table public.company_fleet_roster enable row level security;
revoke all on public.company_fleet_roster from public,anon,authenticated;
grant all on public.company_fleet_roster to service_role;

-- Refuse reconciliation if the observed fleet differs from the reviewed baseline.
do $fleet$
declare
  v_company_workers integer;
  v_surplus_seeded integer;
  v_canonical_companies integer;
begin
  select count(distinct p.agent_id) into v_company_workers
  from public.agent_lifecycle_profiles p
  join public.company_members cm on cm.agent_id=p.agent_id and cm.is_active=true
  where p.lifecycle_status='company';
  select count(*) into v_surplus_seeded from public.agents
  where code between 'ACAD-RES-2026-1501' and 'ACAD-RES-2026-1516';
  select count(*) into v_canonical_companies from public.companies where id between 1 and 37;
  if v_company_workers<>17 or v_surplus_seeded<>16 or v_canonical_companies<>37 then
    raise exception 'Fleet baseline mismatch: company_workers %, surplus_seeded %, canonical_companies %; review before migration',
      v_company_workers,v_surplus_seeded,v_canonical_companies;
  end if;
end $fleet$;

-- Snapshot active workers and the 16 excess reserve identities before any transition.
create table if not exists public.agent_fleet_transition_backup (
  agent_id integer primary key references public.agents(id) on delete restrict,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.agent_fleet_transition_backup enable row level security;
revoke all on public.agent_fleet_transition_backup from public,anon,authenticated;
grant all on public.agent_fleet_transition_backup to service_role;

insert into public.agent_fleet_transition_backup(agent_id,snapshot)
select a.id,jsonb_build_object(
  'agent',to_jsonb(a),
  'profile',to_jsonb(p),
  'company_memberships',coalesce((select jsonb_agg(to_jsonb(cm)) from public.company_members cm where cm.agent_id=a.id),'[]'::jsonb),
  'fleet_membership',to_jsonb(fm)
)
from public.agents a
join public.agent_lifecycle_profiles p on p.agent_id=a.id
left join public.agent_fleet_memberships fm on fm.agent_id=a.id
where (p.lifecycle_status='company' and exists(select 1 from public.company_members cm where cm.agent_id=a.id and cm.is_active=true))
   or (p.lifecycle_status='academy' and a.building_slug='agent-academy')
   or a.code between 'ACAD-RES-2026-1501' and 'ACAD-RES-2026-1516'
on conflict(agent_id) do nothing;

-- Existing company workers return to Academy first; memberships are deactivated, never deleted.
with old_workers as materialized (
  select p.id profile_id,p.agent_id,p.company_id
  from public.agent_lifecycle_profiles p
  where p.lifecycle_status='company'
    and exists(select 1 from public.company_members cm where cm.agent_id=p.agent_id and cm.is_active=true)
), deactivated as (
  update public.company_members cm set is_active=false
  from old_workers w where cm.agent_id=w.agent_id and cm.is_active=true
  returning cm.agent_id
), moved_profiles as (
  update public.agent_lifecycle_profiles p
  set lifecycle_status='academy',company_id=null,assigned_building_slug='agent-academy',
      assignment_duty='Returned company worker: Academy retraining and practical reassessment',
      training_track='academy-foundation-practical',mistakes_this_cycle=0,updated_at=now()
  from old_workers w where p.agent_id=w.agent_id
  returning p.id,p.agent_id,w.company_id
)
insert into public.agent_lifecycle_events(agent_id,profile_id,event_type,from_status,to_status,training_level,company_id,details)
select mp.agent_id,mp.id,'company_worker_returned_to_academy','company','academy',p.training_level,mp.company_id,
       jsonb_build_object('reason','workforce transition; preserve previous company memberships and tasks')
from moved_profiles mp join public.agent_lifecycle_profiles p on p.id=mp.id;

update public.agents a
set building_slug='agent-academy',status='idle',
    current_task='Returned to Academy for practical retraining'
from public.agent_lifecycle_profiles p
where p.agent_id=a.id and p.lifecycle_status='academy'
  and exists(select 1 from public.agent_fleet_transition_backup b where b.agent_id=a.id
    and b.snapshot->'profile'->>'lifecycle_status'='company');

-- Archive 16 excess newly-seeded reserve records to reconcile the workforce to 2,000.
-- Their rows, profiles, cycles and audit history remain intact.
update public.agent_lifecycle_profiles p
set lifecycle_status='inactive',company_id=null,assigned_building_slug='agent-academy',
    assignment_duty='Archived surplus seed identity; preserved for audit, excluded from 2,000 active workforce',
    updated_at=now()
from public.agents a
where p.agent_id=a.id and a.code between 'ACAD-RES-2026-1501' and 'ACAD-RES-2026-1516'
  and p.lifecycle_status='academy';

update public.agents a set status='inactive',building_slug='agent-academy',
  current_task='Archived surplus seed identity; preserved, not deleted'
where a.code between 'ACAD-RES-2026-1501' and 'ACAD-RES-2026-1516';

-- Refuse partial company staffing: the post-transition active Academy pool must be exactly 2,000.
do $fleet$
declare
  v_candidates integer;
  v_slots integer;
begin
  select count(*) into v_candidates
  from public.agent_lifecycle_profiles p
  join public.agents a on a.id=p.agent_id
  left join public.agent_fleet_memberships fm on fm.agent_id=p.agent_id
  where p.lifecycle_status='academy' and a.building_slug='agent-academy'
    and coalesce(fm.pool_status,'bench')<>'inactive';
  select count(*) into v_slots from public.company_fleet_roster where included=true and target_agents=40;
  if v_candidates<>2000 or v_slots<>37 then
    raise exception 'Fleet target mismatch: Academy candidates %, company slots %; no partial assignment applied',
      v_candidates,v_slots;
  end if;
end $fleet$;

-- Clear stale company targeting, then assign exactly 1,480 Academy candidates to 37 x 40 seats.
with academy_pool as (
  select p.agent_id,row_number() over(order by p.agent_id) rn
  from public.agent_lifecycle_profiles p
  join public.agents a on a.id=p.agent_id
  left join public.agent_fleet_memberships fm on fm.agent_id=p.agent_id
  where p.lifecycle_status='academy'
    and a.building_slug='agent-academy'
    and coalesce(fm.pool_status,'bench') <> 'inactive'
), company_slots as (
  select c.id company_id,c.building_slug,c.name,c.industry,seat,
         row_number() over(order by c.id,seat) rn
  from public.company_fleet_roster r
  join public.companies c on c.id=r.company_id
  cross join lateral generate_series(1,40) seat
  where r.included=true and r.target_agents=40
), specialist_roles as (
  select * from (values
    (1,'Research Analyst'),(2,'Planning Specialist'),(3,'Solution Architect'),
    (4,'Production Lead'),(5,'Quality Engineer'),(6,'Automation Engineer'),
    (7,'Security & Compliance Reviewer'),(8,'Performance Engineer'),
    (9,'Documentation Curator'),(10,'Delivery Coordinator'),
    (11,'Product Manager'),(12,'Project Manager'),(13,'Operations Manager'),
    (14,'Resource & Capacity Manager'),(15,'Finance Analyst'),
    (16,'Client Success Specialist'),(17,'UX Researcher'),(18,'UI Designer'),
    (19,'Content Strategist'),(20,'Editor'),(21,'Data Analyst'),
    (22,'Tooling Specialist'),(23,'Integration Engineer'),
    (24,'Reliability Engineer'),(25,'Risk Reviewer'),
    (26,'Legal & Licensing Reviewer'),(27,'Release Manager'),
    (28,'Feedback Analyst'),(29,'Knowledge Engineer'),
    (30,'Independent Reviewer')
  ) r(slot,role_name)
), assignments as (
  select ap.agent_id,cs.company_id,cs.building_slug,cs.name company_name,cs.industry,cs.seat,
         case when cs.seat<=10 then 'Production Worker '||lpad(cs.seat::text,2,'0')
              else sr.role_name end role_name
  from academy_pool ap join company_slots cs on cs.rn=ap.rn
  left join specialist_roles sr on sr.slot=cs.seat-10
  where ap.rn<=1480
)
update public.agent_lifecycle_profiles p
set company_id=asgn.company_id,assigned_building_slug=asgn.building_slug,
    assignment_duty=asgn.role_name||' · '||asgn.company_name||' · practical qualification required before hiring',
    training_track='foundation-practical',updated_at=now()
from assignments asgn where p.agent_id=asgn.agent_id;

with academy_pool as (
  select p.agent_id,row_number() over(order by p.agent_id) rn
  from public.agent_lifecycle_profiles p
  join public.agents a on a.id=p.agent_id
  left join public.agent_fleet_memberships fm on fm.agent_id=p.agent_id
  where p.lifecycle_status='academy' and a.building_slug='agent-academy'
    and coalesce(fm.pool_status,'bench') <> 'inactive'
), specialist_roles as (
  select * from (values
    (1,'Research Analyst'),(2,'Planning Specialist'),(3,'Solution Architect'),
    (4,'Production Lead'),(5,'Quality Engineer'),(6,'Automation Engineer'),
    (7,'Security & Compliance Reviewer'),(8,'Performance Engineer'),
    (9,'Documentation Curator'),(10,'Delivery Coordinator'),
    (11,'Product Manager'),(12,'Project Manager'),(13,'Operations Manager'),
    (14,'Resource & Capacity Manager'),(15,'Finance Analyst'),
    (16,'Client Success Specialist'),(17,'UX Researcher'),(18,'UI Designer'),
    (19,'Content Strategist'),(20,'Editor'),(21,'Data Analyst'),
    (22,'Tooling Specialist'),(23,'Integration Engineer'),
    (24,'Reliability Engineer'),(25,'Risk Reviewer'),
    (26,'Legal & Licensing Reviewer'),(27,'Release Manager'),
    (28,'Feedback Analyst'),(29,'Knowledge Engineer'),(30,'Independent Reviewer')
  ) r(slot,role_name)
), company_slots as (
  select c.id company_id,c.building_slug,c.name company_name,c.industry,seat,
         case when seat<=10 then 'Production Worker '||lpad(seat::text,2,'0')
              else sr.role_name end role_name,
         row_number() over(order by c.id,seat) rn
  from public.company_fleet_roster r join public.companies c on c.id=r.company_id
  cross join lateral generate_series(1,40) seat
  left join specialist_roles sr on sr.slot=seat-10
  where r.included=true and r.target_agents=40
), assignments as (
  select ap.agent_id,cs.company_id,cs.building_slug,cs.company_name,cs.industry,cs.role_name
  from academy_pool ap join company_slots cs on cs.rn=ap.rn where ap.rn<=1480
)
update public.agents a
set role=asgn.role_name,department=asgn.industry,
    status='idle',current_task='Academy qualification for '||asgn.company_name||' · '||asgn.role_name
from assignments asgn where a.id=asgn.agent_id;

-- The 520 remaining Academy agents are unassigned reserve; 1,480 are company candidates.
update public.agent_lifecycle_profiles p
set company_id=null,assigned_building_slug='agent-academy',
    assignment_duty='Academy reserve · daily new practical curriculum · advance only on evidence',
    training_track='academy-foundation-practical',updated_at=now()
from public.agents a
left join public.agent_fleet_memberships fm on fm.agent_id=a.id
where p.agent_id=a.id and p.lifecycle_status='academy'
  and a.building_slug='agent-academy'
  and coalesce(fm.pool_status,'bench') <> 'inactive'
  and p.company_id is null;

-- Fleet capacity represents company+Academy workforce (city staff are outside this 2,000 target).
alter table public.agent_fleet_config drop constraint if exists agent_fleet_config_target_capacity_check;
-- Normalize the existing value before validating the tighter constraint; live legacy rows may be >2,000.
update public.agent_fleet_config set target_capacity=2000,reserve_floor_percent=26,
  max_parallel_jobs=8,updated_at=now() where id=1;
alter table public.agent_fleet_config add constraint agent_fleet_config_target_capacity_check
  check (target_capacity between 50 and 2000);

-- Only company workers count toward the 1,480 active-company fleet cap; 37 city staff remain active separately.
create or replace function public.sync_agent_fleet_membership()
returns trigger language plpgsql security definer set search_path=public as $$
declare
  v_building text;
  v_agent_building text;
  v_pool_status text := 'bench';
  v_target integer := 2000;
  v_reserve_percent integer := 26;
  v_active_count integer := 0;
  v_active_limit integer := 1480;
  v_existing_status text;
begin
  select building_slug into v_agent_building from public.agents where id=new.agent_id;
  v_building := coalesce(new.assigned_building_slug,v_agent_building);
  select target_capacity,reserve_floor_percent into v_target,v_reserve_percent
    from public.agent_fleet_config where id=1 for update;
  v_active_limit := greatest(1,v_target-ceil(v_target*v_reserve_percent/100.0)::integer);

  if new.lifecycle_status='training' then
    v_pool_status := 'training';
  elsif new.lifecycle_status='city_staff' then
    v_pool_status := 'active';
  elsif new.lifecycle_status='company' then
    select pool_status into v_existing_status from public.agent_fleet_memberships where agent_id=new.agent_id;
    if v_existing_status='active' then
      v_pool_status := 'active';
    else
      select count(*) into v_active_count
      from public.agent_fleet_memberships fm
      join public.agent_lifecycle_profiles p on p.agent_id=fm.agent_id
      where fm.pool_status='active' and p.lifecycle_status='company';
      v_pool_status := case when v_active_count<v_active_limit then 'active' else 'reserve' end;
    end if;
  elsif new.lifecycle_status in ('expelled','inactive') then
    v_pool_status := 'inactive';
  end if;

  insert into public.agent_fleet_memberships(agent_id,role_template_id,pool_status,assigned_building_slug,updated_at)
  values(new.agent_id,new.role_template_id,v_pool_status,v_building,now())
  on conflict(agent_id) do update set
    role_template_id=coalesce(excluded.role_template_id,agent_fleet_memberships.role_template_id),
    assigned_building_slug=coalesce(excluded.assigned_building_slug,agent_fleet_memberships.assigned_building_slug),
    pool_status=case when agent_fleet_memberships.pool_status='active' and excluded.pool_status='active'
      then 'active' else excluded.pool_status end,
    updated_at=now();
  return new;
end $$;
revoke all on function public.sync_agent_fleet_membership() from public,anon,authenticated;

-- Do not let Academy workers graduate into a stalled 'interview' state: successful reserve practicals
-- advance one level and enroll the next strict cycle. Evidence is mandatory.
create or replace function public.promote_academy_agent_level(p_agent_id integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_profile public.agent_lifecycle_profiles%rowtype;
  v_cycle public.agent_training_cycles%rowtype;
  v_next_level integer;
  v_next_cycle integer;
  v_next_cycle_id bigint;
begin
  select * into v_profile from public.agent_lifecycle_profiles where agent_id=p_agent_id for update;
  if not found or v_profile.lifecycle_status<>'interview' then
    raise exception 'Agent must pass a practical cycle before Academy promotion';
  end if;
  select * into v_cycle from public.agent_training_cycles
  where agent_id=p_agent_id and status='passed'
  order by cycle_number desc limit 1 for update;
  if not found or v_cycle.score<80 or v_cycle.mistakes>=10
     or nullif(trim(v_cycle.submission),'') is null or v_cycle.evaluation is null then
    raise exception 'Promotion requires a passed practical submission and evaluation evidence';
  end if;
  v_next_level:=v_profile.training_level+1;
  select coalesce(max(cycle_number),0)+1 into v_next_cycle
    from public.agent_training_cycles where agent_id=p_agent_id;
  update public.agent_lifecycle_profiles set lifecycle_status='academy',
    training_level=v_next_level,training_track='strict_level_'||v_next_level::text,
    assigned_building_slug='agent-academy',
    assignment_duty='Academy advanced level '||v_next_level||' · new practical and independent evaluation',
    mistakes_this_cycle=0,last_training_score=v_cycle.score,last_evaluated_at=now(),updated_at=now()
  where id=v_profile.id;
  update public.agents set building_slug='agent-academy',status='idle',
    current_task='Promoted to Academy level '||v_next_level||' · next practical queued'
  where id=p_agent_id;
  insert into public.agent_training_cycles(agent_id,profile_id,level,track,cycle_number,status)
  values(p_agent_id,v_profile.id,v_next_level,'strict_level_'||v_next_level::text,v_next_cycle,'enrolled')
  returning id into v_next_cycle_id;
  insert into public.agent_lifecycle_events(agent_id,profile_id,event_type,from_status,to_status,training_level,
    score,mistake_count,training_cycle_id,details)
  values(p_agent_id,v_profile.id,'academy_level_promoted','interview','academy',v_next_level,
    v_cycle.score,v_cycle.mistakes,v_cycle.id,jsonb_build_object('next_cycle_id',v_next_cycle_id,'evidence_required',true));
  return jsonb_build_object('ok',true,'agent_id',p_agent_id,'training_level',v_next_level,
    'cycle_id',v_next_cycle_id,'status','academy');
end $$;
revoke all on function public.promote_academy_agent_level(integer) from public,anon,authenticated;
grant execute on function public.promote_academy_agent_level(integer) to service_role;

-- Keep concurrent claims safe and exclude archived identities.
create or replace function public.claim_next_academy_agent()
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_agent_id integer;
  v_company_id integer;
  v_training jsonb;
  v_next_level integer;
begin
  select p.agent_id,p.company_id into v_agent_id,v_company_id
  from public.agent_lifecycle_profiles p
  join public.agent_fleet_memberships fm on fm.agent_id=p.agent_id
  where p.lifecycle_status='academy' and fm.pool_status<>'inactive'
  order by p.completed_training_cycles asc,p.last_evaluated_at asc nulls first,p.agent_id asc
  limit 1 for update of p skip locked;
  if v_agent_id is null then return jsonb_build_object('ok',true,'no_agents',true); end if;
  select training_level into v_next_level from public.agent_lifecycle_profiles where agent_id=v_agent_id;
  v_training:=public.start_agent_training(v_agent_id,
    case when v_next_level=0 then 'foundation-practical' else 'strict_level_'||v_next_level::text end);
  return jsonb_build_object('ok',true,'no_agents',false,'agent_id',v_agent_id,
    'company_id',v_company_id,'training',v_training);
end $$;
revoke all on function public.claim_next_academy_agent() from public,anon,authenticated;
grant execute on function public.claim_next_academy_agent() to service_role;

-- Manual roster activation must obey the same lifecycle, readiness and global fleet limits as hiring.
create or replace function public.set_company_member_active(p_member_id integer,p_is_active boolean)
returns jsonb language plpgsql security definer set search_path=public as $fleet$
declare
  v_member public.company_members%rowtype;
  v_profile public.agent_lifecycle_profiles%rowtype;
  v_review_status text;
  v_company_active integer;
  v_global_active integer;
  v_active_limit integer;
  v_target integer;
  v_reserve_percent integer;
  v_other_members integer;
begin
  select * into v_member from public.company_members where id=p_member_id for update;
  if not found then raise exception 'Company roster member not found'; end if;

  if not p_is_active then
    update public.company_members set is_active=false where id=p_member_id returning * into v_member;
    if v_member.agent_id is not null then
      update public.agent_fleet_memberships set pool_status='reserve',updated_at=now()
      where agent_id=v_member.agent_id and pool_status='active';
    end if;
    return jsonb_build_object('ok',true,'member',to_jsonb(v_member));
  end if;

  if v_member.agent_id is null then
    raise exception 'Roster entry has no linked agent; link and qualify an Academy agent first';
  end if;
  select * into v_profile from public.agent_lifecycle_profiles
    where agent_id=v_member.agent_id for update;
  if not found or v_profile.lifecycle_status<>'company' or v_profile.company_id is distinct from v_member.company_id then
    raise exception 'Agent is not Academy-qualified and assigned to this company';
  end if;

  perform 1 from public.companies where id=v_member.company_id for update;
  if not found then raise exception 'Company not found'; end if;
  select review_status into v_review_status from public.company_fleet_roster
    where company_id=v_member.company_id and included=true for update;
  if v_review_status is distinct from 'ready' then
    raise exception 'Company review is not ready; remediate gaps before activation';
  end if;

  select count(*) into v_other_members from public.company_members
    where agent_id=v_member.agent_id and is_active=true and id<>p_member_id;
  if v_other_members>0 then raise exception 'Agent already has another active company membership'; end if;

  select count(*) into v_company_active from public.company_members
    where company_id=v_member.company_id and is_active=true and id<>p_member_id;
  if v_company_active>=40 then raise exception 'Company has reached its 40-agent active limit'; end if;

  select target_capacity,reserve_floor_percent into v_target,v_reserve_percent
    from public.agent_fleet_config where id=1 for update;
  if v_target is null or v_reserve_percent is null then raise exception 'Agent fleet configuration is missing'; end if;
  v_active_limit:=greatest(1,v_target-ceil(v_target*v_reserve_percent/100.0)::integer);
  select count(*) into v_global_active from public.company_members
    where is_active=true and id<>p_member_id;
  if v_global_active>=v_active_limit then
    raise exception 'Global company fleet limit reached; keep agent in reserve until a seat opens';
  end if;

  update public.company_members set is_active=true where id=p_member_id returning * into v_member;
  insert into public.agent_fleet_memberships(agent_id,role_template_id,pool_status,assigned_building_slug,updated_at)
  values(v_member.agent_id,v_profile.role_template_id,'active',
    coalesce(v_profile.assigned_building_slug,'agent-academy'),now())
  on conflict(agent_id) do update set
    role_template_id=coalesce(excluded.role_template_id,agent_fleet_memberships.role_template_id),
    pool_status='active',
    assigned_building_slug=excluded.assigned_building_slug,
    updated_at=now();

  return jsonb_build_object('ok',true,'member',to_jsonb(v_member),'active_limit',v_active_limit);
end $fleet$;
revoke all on function public.set_company_member_active(integer,boolean) from public,anon,authenticated;
grant execute on function public.set_company_member_active(integer,boolean) to service_role;

-- Hiring requires reviewed/remediated company readiness, passed Academy practical and <=40 active members.
create or replace function public.hire_lifecycle_agent(p_agent_id integer,p_company_id integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  v_profile public.agent_lifecycle_profiles%rowtype;
  v_company public.companies%rowtype;
  v_agent public.agents%rowtype;
  v_active_count integer;
  v_member_id integer;
  v_review_status text;
  v_evidence boolean := false;
begin
  select * into v_profile from public.agent_lifecycle_profiles where agent_id=p_agent_id for update;
  if not found or v_profile.lifecycle_status<>'interview' then
    raise exception 'Agent must pass Academy and be interview-eligible before hiring';
  end if;
  if v_profile.company_id is not null and v_profile.company_id<>p_company_id then
    raise exception 'Candidate is assigned to a different company';
  end if;
  select exists(
    select 1 from (
      select tc.status,tc.score,tc.mistakes,tc.submission,tc.evaluation
      from public.agent_training_cycles tc where tc.agent_id=p_agent_id
      order by tc.cycle_number desc limit 1
    ) latest
    where latest.status='passed' and latest.score>=80 and latest.mistakes<10
      and nullif(trim(latest.submission),'') is not null and latest.evaluation is not null
  ) into v_evidence;
  if not v_evidence then raise exception 'Hiring requires passed practical submission and evaluation evidence'; end if;
  select * into v_company from public.companies where id=p_company_id for update;
  if not found then raise exception 'Company not found'; end if;
  select review_status into v_review_status from public.company_fleet_roster
    where company_id=p_company_id and included=true;
  if v_review_status is distinct from 'ready' then
    raise exception 'Company fleet review is not ready; remediate company gaps before hiring';
  end if;
  select count(*) into v_active_count from public.company_members
    where company_id=p_company_id and is_active=true;
  if v_active_count>=40 then raise exception 'Company has reached its 40-agent active limit'; end if;
  select * into v_agent from public.agents where id=p_agent_id for update;
  insert into public.company_members(company_id,agent_id,agent_name,is_active)
    values(p_company_id,p_agent_id,v_agent.name,true) returning id into v_member_id;
  update public.agent_lifecycle_profiles set lifecycle_status='company',company_id=p_company_id,
    assigned_building_slug=v_company.building_slug,assignment_duty=null,mistakes_this_cycle=0,
    training_track=null,updated_at=now() where id=v_profile.id;
  update public.agents set building_slug=v_company.building_slug,status='idle',
    current_task='Hired by '||v_company.name where id=p_agent_id;
  insert into public.agent_lifecycle_events(agent_id,profile_id,event_type,from_status,to_status,training_level,
    score,company_id,details)
  values(p_agent_id,v_profile.id,'company_hired','interview','company',v_profile.training_level,
    v_profile.current_score,p_company_id,jsonb_build_object('company_member_id',v_member_id));
  return jsonb_build_object('ok',true,'agent_id',p_agent_id,'company_id',p_company_id,'company_member_id',v_member_id);
end $$;
revoke all on function public.hire_lifecycle_agent(integer,integer) from public,anon,authenticated;
grant execute on function public.hire_lifecycle_agent(integer,integer) to service_role;

commit;
