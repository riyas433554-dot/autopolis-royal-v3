-- Autopolis core schema baseline, extracted from supabase/schema.sql.
-- DDL only: intentionally excludes all demo/seed INSERT statements.
-- IF NOT EXISTS keeps this additive for databases initialized from schema.sql.

CREATE TABLE IF NOT EXISTS + seed guarded by ON CONFLICT / NOT EXISTS.
-- Secrets: NONE in this file. OAuth tokens (if ever added) must be stored encrypted
-- server-side only — never in frontend code, never in this file.
-- After running, verify at:  /api/bootstrap
-- ═══════════════════════════════════════════════════════════════════════════

-- ── Core city ────────────────────────────────────────────────────────────────
create table if not exists buildings (
  id serial primary key, slug text not null, name text, purpose text, district text,
  description text, status text default 'operational', departments text,
  system_name text, version text, floors integer default 3
);

create table if not exists agents (
  id serial primary key, name text, code text, role text, department text,
  building_slug text, status text default 'idle', current_task text, avatar_color text default '#c9a227'
);

create table if not exists tasks (
  id serial primary key, title text, building_slug text, agent_name text,
  status text default 'queued', progress integer default 0, priority text default 'medium',
  created_at timestamptz default now()
);

create table if not exists activity (
  id serial primary key, type text, title text, building_slug text, detail text,
  created_at timestamptz default now()
);

create table if not exists posts (
  id serial primary key, author_name text, author_handle text, content text,
  image_url text default '', likes integer default 0, shares integer default 0,
  hashtags text default '', is_draft boolean default false, created_at timestamptz default now()
);

create table if not exists comments (
  id serial primary key, post_id integer references posts(id) on delete cascade,
  author_name text, content text, parent_id integer, created_at timestamptz default now()
);

create table if not exists bookmarks (
  id serial primary key, post_id integer references posts(id) on delete cascade, user_email text
);

create table if not exists conversations (
  id serial primary key, participant_name text, participant_handle text,
  last_message text, unread integer default 0, avatar_color text default '#c9a227'
);

create table if not exists messages (
  id serial primary key, conversation_id integer references conversations(id) on delete cascade,
  sender_name text, content text, is_read boolean default false, created_at timestamptz default now()
);

create table if not exists notifications (
  id serial primary key, type text, title text, detail text,
  is_read boolean default false, created_at timestamptz default now()
);

create table if not exists profiles (
  id serial primary key, name text, handle text, bio text, avatar_color text default '#c9a227',
  followers integer default 0, following integer default 0, building_slug text
);

create table if not exists scheduled_posts (
  id serial primary key, content text, platform text, scheduled_for text default '', status text default 'draft'
);

create table if not exists connected_accounts (
  id serial primary key, provider text,            -- 'meta' | 'youtube'
  account_name text, account_id text, avatar_url text,
  status text default 'connected', last_sync timestamptz, created_at timestamptz default now()
  -- NOTE: real OAuth tokens must NEVER be stored in plaintext or in the frontend.
);

create table if not exists companies (
  id serial primary key, name text not null, building_slug text, industry text,
  balance_coins integer default 0, daily_token_budget integer default 50000,
  tokens_used_today integer default 0, color text default '#c9a227', created_at timestamptz default now()
);

create table if not exists company_members (   -- RULE (enforced in /api/members): max 2 is_active per company
  id serial primary key, company_id integer references companies(id) on delete cascade,
  agent_id integer, agent_name text, is_active boolean default false
);

create table if not exists outputs (
  id serial primary key, title text, type text default 'report',
  company_id integer references companies(id) on delete cascade,
  agent_name text, building_slug text, status text default 'in_library',
  views integer default 0, likes integer default 0, tokens_used integer default 0,
  earning_coins integer default 0, created_at timestamptz default now()
);

create table if not exists reviews (
  id serial primary key, output_id integer references outputs(id) on delete cascade,
  reviewer_name text, stars integer, comment text, created_at timestamptz default now()
);

create table if not exists awards (
  id serial primary key, title text, recipient text, category text, prize_coins integer default 0,
  output_id integer references outputs(id) on delete set null, created_at timestamptz default now()
);

create table if not exists treasury_txns (
  id serial primary key, company_id integer references companies(id) on delete cascade,
  type text, amount integer default 0, note text, created_at timestamptz default now()
);

create table if not exists dispatch_inbox (
  id serial primary key, source text default 'owner', title text, detail text,
  company_id integer, building_slug text, agent_name text, status text default 'new',
  created_at timestamptz default now()
);

create table if not exists resources (
  id serial primary key, title text, url text default '', type text default 'reference',
  tags text default '', added_by text default 'Owner', created_at timestamptz default now()
);

create table if not exists client_leads (
  id serial primary key, business_name text, contact_name text, need text,
  source_url text, source_label text, is_live boolean default false, score integer default 50,
  stage text default 'lead',  -- lead|contacted|proposal|deal|delivery|paid
  company_id integer references companies(id) on delete set null,
  finder_name text, outreach_draft text, outreach_approved boolean default false,
  proposal_draft text, follow_up text, created_at timestamptz default now()
);

create table if not exists deals (
  id serial primary key, lead_id integer references client_leads(id) on delete cascade,
  company_id integer references companies(id) on delete cascade,
  title text, value_coins integer default 0, status text default 'active', -- active|delivered|paid
  created_at timestamptz default now()
);

create unique index if not exists buildings_slug_unique on buildings (slug);
