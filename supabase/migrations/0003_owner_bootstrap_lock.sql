-- =============================================================================
--  NEXMINE — Migration 0003: Atomic One-Time Owner Bootstrap Lock
--  Guarantees at the database level that at most one 'owner' account can ever
--  be created, preventing concurrent first-run setup races.
-- =============================================================================

create unique index if not exists admin_users_single_owner_uniq
  on public.admin_users (role)
  where role = 'owner';

-- Ensure RLS stays enabled on all tables introduced in earlier migrations
alter table if exists public.admin_users enable row level security;
alter table if exists public.admin_audit_logs enable row level security;
