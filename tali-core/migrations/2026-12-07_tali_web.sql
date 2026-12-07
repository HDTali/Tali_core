-- ============================================================
-- Website Tali (07.12.2026): Tali sessions and coach messages.
-- ONLY ADDS two new tables. No existing table, column or row is changed.
-- Run by Nataly on 07.12.2026. Safe to run twice ("if not exists").
-- Consents: no change to the consents table. Saving the archetype PDF is
-- recorded as 'reading_pdf', news as 'news'; the programme purchase consent is
-- kept in orders.consent_text, like other orders.
-- ============================================================
create table if not exists tali_sessions (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  web_chart_id uuid not null references web_charts(id),
  user_id uuid references users(id) on delete set null,
  email text,
  lang text not null check (lang in ('en','uk','ru')),
  topic text not null default 'work',
  name text,
  intake jsonb not null default '{}',
  archetype jsonb,
  status text not null default 'intake' check (status in ('intake','archetype','paid','finished')),
  order_ref text references orders(order_ref),
  sections jsonb not null default '{}',
  steps_done jsonb not null default '{}',
  coach_used int not null default 0,
  coach_limit int not null default 30,
  paid_at timestamptz,
  expires_at timestamptz,
  alert_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tali_sessions_email_idx on tali_sessions (email);

create table if not exists tali_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references tali_sessions(id) on delete cascade,
  section int not null,
  role text not null check (role in ('user','assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists tali_messages_session_idx on tali_messages (session_id, created_at);
