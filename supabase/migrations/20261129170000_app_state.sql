-- Mutable app state for the Sponsor Growth Center (edits, tasks, settings) as one versioned JSON document.
-- Source data stays immutable (static JSON); only the overlay of changes is stored here.
create table if not exists public.app_state (
  id text primary key,
  overlay jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.app_state enable row level security;
-- No policies: browsers (anon/authenticated) get no access; only the Edge Function's secret key (service_role) reads/writes.
revoke all on public.app_state from anon, authenticated;
grant select, insert, update on public.app_state to service_role;
