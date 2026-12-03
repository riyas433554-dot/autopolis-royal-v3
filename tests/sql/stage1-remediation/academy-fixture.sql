\set ON_ERROR_STOP on

CREATE TABLE public.stage1_companies (
  id integer PRIMARY KEY,
  building_slug text NOT NULL
);

INSERT INTO public.stage1_companies(id, building_slug)
SELECT i,
       CASE
         WHEN i = 1 THEN 'app-company'
         WHEN i = 2 THEN 'website-company'
         ELSE 'portfolio-company-' || i::text
       END
FROM generate_series(1, 17) AS i;

INSERT INTO public.stage1_companies(id, building_slug)
VALUES (18, 'manual-company-building');

CREATE TABLE public.stage1_agents (
  id integer PRIMARY KEY,
  name text NOT NULL
);

INSERT INTO public.stage1_agents(id, name)
SELECT 73 + i, 'Fixture Company Worker ' || i::text
FROM generate_series(1, 17) AS i;

INSERT INTO public.stage1_agents(id, name)
VALUES (91, 'Fixture Academy Agent'), (92, 'Fixture Existing Location Agent');

CREATE TABLE public.stage1_role_templates (
  id integer PRIMARY KEY,
  default_building_slug text NOT NULL
);

INSERT INTO public.stage1_role_templates(id, default_building_slug)
SELECT 100 + c.id, c.building_slug
FROM public.stage1_companies c
WHERE c.id BETWEEN 1 AND 17;

INSERT INTO public.stage1_role_templates(id, default_building_slug)
VALUES (118, 'manual-role-building');

CREATE TABLE public.stage1_lifecycle_profiles (
  id integer PRIMARY KEY,
  agent_id integer NOT NULL UNIQUE REFERENCES public.stage1_agents(id),
  company_id integer REFERENCES public.stage1_companies(id),
  role_template_id integer REFERENCES public.stage1_role_templates(id),
  lifecycle_status text NOT NULL,
  assigned_building_slug text,
  training_track text,
  assignment_duty text
);

INSERT INTO public.stage1_lifecycle_profiles(
  id, agent_id, company_id, role_template_id, lifecycle_status,
  assigned_building_slug, training_track, assignment_duty
)
SELECT 72 + i, 73 + i, i, 100 + i, 'company',
       NULL, 'keep-track', 'keep-duty'
FROM generate_series(1, 17) AS i;

INSERT INTO public.stage1_lifecycle_profiles(
  id, agent_id, company_id, role_template_id, lifecycle_status,
  assigned_building_slug, training_track, assignment_duty
)
VALUES
  (90, 91, NULL, NULL, 'academy', 'agent-academy', 'academy-track', 'academy-duty'),
  (91, 92, 18, 118, 'company', 'manual-location', 'manual-track', 'manual-duty');

CREATE TABLE public.stage1_profiles_before AS
SELECT * FROM public.stage1_lifecycle_profiles;

CREATE TABLE public.stage1_repair_audit (
  updated_count integer NOT NULL
);
