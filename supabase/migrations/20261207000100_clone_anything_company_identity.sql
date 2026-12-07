-- Align the existing clone-lab company with its already-defined building identity.
-- Idempotent: updates the existing company row; does not create a duplicate.
update public.companies
set name = 'Clone Anything Company',
    industry = 'Clean-room software recreation, app and website reverse-engineering, feature analysis, independent rebuilds, compatibility testing and originality review'
where building_slug = 'clone-lab'
  and name <> 'Clone Anything Company';

-- Recover safely if the company row is missing, using the existing building.
insert into public.companies
  (name, building_slug, industry, balance_coins, daily_token_budget, tokens_used_today, color)
select
  'Clone Anything Company',
  'clone-lab',
  'Clean-room software recreation, app and website reverse-engineering, feature analysis, independent rebuilds, compatibility testing and originality review',
  0,
  50000,
  0,
  '#f43f5e'
where exists (select 1 from public.buildings where slug = 'clone-lab')
  and not exists (select 1 from public.companies where building_slug = 'clone-lab');
