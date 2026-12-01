-- Establish 50 company buildings with 10 agents each (500 company workforce target).
-- Academy candidates remain in Academy until they pass an independently evaluated practical cycle.
-- Existing 17 company hires and 35 Academy agents are reused; no duplicate identities are created.

insert into public.buildings (slug,name,purpose,district,description,status,departments,system_name,version,floors)
values
('design-studio','Autopolis Design Studio','Brand systems, UI/UX and visual design','Creative District','Design, product visuals, design systems and creative production','operational','Design and Creative Services','Design Studio','1.0',3),
('music-production','Autopolis Music Production','Original music, sound design and audio post-production','Creative District','Original compositions, sound effects, mixing and sound delivery','operational','Music and Audio Production','Music Studio','1.0',3),
('education-academy','Autopolis Learning Academy','Learning content, curriculum and educational products','Knowledge District','Curriculum design, learning media and educational technology','operational','Education and Learning Products','Learning Academy','1.0',3),
('legal-services','Autopolis Legal Operations','Legal research, contract workflows and compliance support','Professional District','Non-lawyer research and document operations with professional review gates','operational','Legal Operations and Compliance','Legal Operations','1.0',3),
('finance-analytics','Autopolis Finance Analytics','Financial modeling, business intelligence and reporting','Business District','Financial analysis, forecasting and management reporting','operational','Finance and Analytics','Finance Analytics','1.0',3),
('ecommerce-market','Autopolis Commerce Studio','E-commerce storefronts, product catalogues and conversion optimization','Business District','Commerce systems, catalog operations and customer journeys','operational','E-commerce and Commerce Operations','Commerce Studio','1.0',3),
('product-lab','Autopolis Product Lab','Product strategy, prototyping and product operations','Innovation District','Product discovery, requirements, prototypes and product validation','operational','Product Management and Prototyping','Product Lab','1.0',3),
('robotics-lab','Autopolis Robotics Lab','Robotics concepts, simulation and embedded systems','Innovation District','Robotics research, simulation, embedded software and testing','operational','Robotics and Embedded Systems','Robotics Lab','1.0',3),
('localization-studio','Autopolis Localization Studio','Localization, translation workflows and internationalization','Knowledge District','Multilingual content, localization QA and internationalization','operational','Localization and Language Services','Localization Studio','1.0',3),
('cloud-infrastructure','Autopolis Cloud Infrastructure','Cloud architecture, deployment engineering and reliability','Technology District','Cloud operations, infrastructure automation and reliability engineering','operational','Cloud and Infrastructure Engineering','Cloud Infrastructure','1.0',3),
('data-science','Autopolis Data Science Lab','Data engineering, analytics and applied research','Technology District','Data pipelines, analytics, experimentation and applied research','operational','Data Engineering and Applied Science','Data Science Lab','1.0',3),
('customer-success','Autopolis Customer Success','Customer onboarding, support operations and retention','Business District','Customer success operations, support knowledge and retention systems','operational','Customer Success and Support','Customer Success','1.0',3),
('publishing-house','Autopolis Publishing House','Editorial production, publishing and content distribution','Creative District','Editorial workflows, publishing, fact checking and distribution','operational','Publishing and Editorial','Publishing House','1.0',3),
('architecture-studio','Autopolis Architecture Studio','Architecture concepts, spatial design and visualization','Creative District','Architecture design support, spatial visualization and documentation','operational','Architecture and Visualization','Architecture Studio','1.0',3)
on conflict (slug) do nothing;

-- Every non-Academy building has a company record. Preserve existing company names/settings.
insert into public.companies (name,building_slug,industry)
select b.name || ' Company', b.slug,
       coalesce(nullif(trim(b.departments),''),nullif(trim(b.purpose),''),b.name)
from public.buildings b
where b.slug <> 'agent-academy'
  and not exists (select 1 from public.companies c where c.building_slug=b.slug);

-- Reuse the 35 existing Academy profiles as candidates for the first 35 open company seats.
-- Company active members are counted from the actual hiring table, not from city staff.
with company_load as (
  select c.id company_id,c.building_slug,c.name,c.industry,
         count(cm.id) filter (where cm.is_active=true)::int active_count
  from public.companies c
  left join public.company_members cm on cm.company_id=c.id
  where c.building_slug is not null
  group by c.id,c.building_slug,c.name,c.industry
), open_seats as (
  select cl.*, seat,
         row_number() over(order by cl.company_id,seat) rn
  from company_load cl
  cross join lateral generate_series(cl.active_count+1,10) seat
), academy_candidates as (
  select p.agent_id,row_number() over(order by p.agent_id) rn
  from public.agent_lifecycle_profiles p
  join public.agents a on a.id=p.agent_id
  where p.lifecycle_status='academy' and a.building_slug='agent-academy'
), assigned as (
  select ac.agent_id,s.company_id,s.building_slug,s.name,s.industry,s.seat
  from academy_candidates ac join open_seats s on s.rn=ac.rn
  where ac.rn <= 35
)
update public.agent_lifecycle_profiles p
set company_id=assigned.company_id,
    assigned_building_slug=assigned.building_slug,
    assignment_duty=coalesce(nullif(trim(a.role),''),'Academy candidate') || ' practical training for ' || assigned.name,
    training_track='foundation-practical',
    updated_at=now()
from assigned join public.agents a on a.id=assigned.agent_id
where p.agent_id=assigned.agent_id;

-- Enroll existing Academy profiles that have no training cycle yet; this is queueing, not a claimed pass.
insert into public.agent_training_cycles
(agent_id,profile_id,level,track,cycle_number,status)
select p.agent_id,p.id,p.training_level,'foundation-practical',
       coalesce((select max(tc.cycle_number)+1 from public.agent_training_cycles tc where tc.agent_id=p.agent_id),1),
       'enrolled'
from public.agent_lifecycle_profiles p
where p.lifecycle_status='academy'
  and not exists (select 1 from public.agent_training_cycles tc where tc.agent_id=p.agent_id and tc.status in ('enrolled','in_progress'));

-- Create only the remaining company-seat candidates. They live in Academy until a real
-- practical submission and independent evaluation passes the existing hiring gate.
with company_load as (
  select c.id company_id,c.building_slug,c.name,c.industry,
         count(cm.id) filter (where cm.is_active=true)::int active_count
  from public.companies c
  left join public.company_members cm on cm.company_id=c.id
  where c.building_slug is not null
  group by c.id,c.building_slug,c.name,c.industry
), open_seats as (
  select cl.*, seat,
         row_number() over(order by cl.company_id,seat) rn
  from company_load cl
  cross join lateral generate_series(cl.active_count+1,10) seat
), academy_candidates as (
  select p.agent_id,row_number() over(order by p.agent_id) rn
  from public.agent_lifecycle_profiles p
  join public.agents a on a.id=p.agent_id
  where p.lifecycle_status='academy' and a.building_slug='agent-academy'
), new_seats as (
  select s.* from open_seats s
  where s.rn > (select count(*) from academy_candidates)
), role_catalog as (
  select * from (values
    (1,'Research & Brief Analyst','Researches requirements and prepares source-backed briefs.'),
    (2,'Planning & Scheduling Specialist','Turns briefs into scoped plans, milestones and dependencies.'),
    (3,'Solution Architect','Designs a practical solution and defines interfaces and constraints.'),
    (4,'Production Specialist','Creates the core role-specific deliverable using available tools.'),
    (5,'Quality & Test Engineer','Validates deliverables against acceptance criteria and records defects.'),
    (6,'Automation Specialist','Identifies repeatable work and builds safe automation where supported.'),
    (7,'Security & Compliance Reviewer','Checks privacy, security, licensing and operational risks.'),
    (8,'Performance Optimizer','Measures quality and efficiency and proposes evidence-based improvements.'),
    (9,'Documentation & Knowledge Curator','Creates clear handoff notes, reusable knowledge and documentation.'),
    (10,'Delivery & Operations Coordinator','Coordinates handoff, status, dependencies and final evidence.')
  ) r(slot,role_name,role_description)
), prepared as (
  select ns.company_id,ns.building_slug,ns.name company_name,ns.industry,ns.seat,
         rc.role_name,rc.role_description,
         'AF-'||ns.company_id::text||'-'||ns.seat::text agent_code,
         ns.name||' · Academy '||rc.role_name||' '||lpad(ns.seat::text,2,'0') agent_name
  from new_seats ns join role_catalog rc on rc.slot=ns.seat
), inserted_agents as (
  insert into public.agents(name,code,role,department,building_slug,status,current_task)
  select agent_name,agent_code,
         role_name||' for '||company_name||'. '||role_description||' Apply the company industry and building purpose to every practical task; produce verifiable work, cite assumptions, validate output, and never claim external actions without tool evidence.',
         coalesce(nullif(trim(industry),''),company_name),
         'agent-academy','idle','Queued for Academy practical training'
  from prepared
  returning id,code,name,role,department
), agent_targets as (
  select ia.id agent_id,ia.code,ia.name,ia.role,ia.department,
         split_part(ia.code,'-',2)::integer company_id,
         split_part(ia.code,'-',3)::integer seat
  from inserted_agents ia
), profiles as (
  insert into public.agent_lifecycle_profiles
  (agent_id,origin,source_description,source_tools,lifecycle_status,training_level,training_track,
   company_id,current_score,mistakes_this_cycle,lifetime_mistakes,completed_training_cycles,
   assigned_building_slug,assignment_duty)
  select at.agent_id,'scratch',
         'Autopolis 500-agent company fleet role. Academy practical training required before hiring. Role: '||at.role,
         'Model-driven role-specific practical submission; independent evaluator; existing Academy lifecycle and hire RPC.',
         'academy',0,'foundation-practical',at.company_id,0,0,0,0,c.building_slug,
         at.role
  from agent_targets at join public.companies c on c.id=at.company_id
  returning id,agent_id,company_id,assigned_building_slug,assignment_duty
), cycles as (
  insert into public.agent_training_cycles(agent_id,profile_id,level,track,cycle_number,status)
  select p.agent_id,p.id,0,'foundation-practical',1,'enrolled'
  from profiles p
  returning id,agent_id,profile_id
)
insert into public.agent_lifecycle_events
(agent_id,profile_id,event_type,from_status,to_status,training_level,training_cycle_id,details)
select c.agent_id,c.profile_id,'academy_enrolled',null,'academy',0,c.id,
       jsonb_build_object('fleet_target',500,'training_track','foundation-practical','hire_after_pass',true)
from cycles c;

-- Expand the actual hire cap from 2 to 10 active members per company.
create or replace function public.hire_lifecycle_agent(p_agent_id integer,p_company_id integer)
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  v_profile public.agent_lifecycle_profiles%rowtype;
  v_company public.companies%rowtype;
  v_agent public.agents%rowtype;
  v_active_count integer;
  v_member_id integer;
begin
  select * into v_profile from public.agent_lifecycle_profiles
    where agent_id=p_agent_id for update;
  if not found or v_profile.lifecycle_status <> 'interview' then
    raise exception 'Agent must pass Academy and be interview-eligible before hiring';
  end if;
  if v_profile.company_id is not null and v_profile.company_id <> p_company_id then
    raise exception 'Candidate is assigned to a different company';
  end if;
  select * into v_company from public.companies where id=p_company_id for update;
  if not found then raise exception 'Company not found'; end if;
  select count(*) into v_active_count from public.company_members
    where company_id=p_company_id and is_active=true;
  if v_active_count >= 10 then raise exception 'Company has reached its 10-agent active limit'; end if;
  select * into v_agent from public.agents where id=p_agent_id for update;
  insert into public.company_members(company_id,agent_id,agent_name,is_active)
    values(p_company_id,p_agent_id,v_agent.name,true)
    returning id into v_member_id;
  update public.agent_lifecycle_profiles set lifecycle_status='company',
    company_id=p_company_id,assigned_building_slug=v_company.building_slug,
    assignment_duty=null,mistakes_this_cycle=0,training_track=null,updated_at=now()
    where id=v_profile.id;
  update public.agents set building_slug=v_company.building_slug,status='idle',
    current_task='Hired by '||v_company.name where id=p_agent_id;
  insert into public.agent_lifecycle_events
    (agent_id,profile_id,event_type,from_status,to_status,training_level,
     score,company_id,details)
  values(p_agent_id,v_profile.id,'company_hired','interview','company',
    v_profile.training_level,v_profile.current_score,p_company_id,
    jsonb_build_object('company_member_id',v_member_id));
  return jsonb_build_object('ok',true,'agent_id',p_agent_id,
    'company_id',p_company_id,'company_member_id',v_member_id);
end;
$function$;

revoke all on function public.hire_lifecycle_agent(integer,integer) from public,anon,authenticated;
grant execute on function public.hire_lifecycle_agent(integer,integer) to service_role;
