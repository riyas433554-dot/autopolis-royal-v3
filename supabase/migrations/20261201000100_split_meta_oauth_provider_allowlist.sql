-- Allow the split Facebook and Instagram provider IDs introduced by PR #58.
-- Keep legacy 'meta' records/tokens readable for existing connected accounts.
begin;

alter table autopolis_private.oauth_states
  drop constraint if exists oauth_states_provider_check;
alter table autopolis_private.oauth_states
  add constraint oauth_states_provider_check
  check (provider in ('meta', 'facebook', 'instagram', 'youtube'));

alter table autopolis_private.oauth_tokens
  drop constraint if exists oauth_tokens_provider_check;
alter table autopolis_private.oauth_tokens
  add constraint oauth_tokens_provider_check
  check (provider in ('meta', 'facebook', 'instagram', 'youtube'));

commit;
