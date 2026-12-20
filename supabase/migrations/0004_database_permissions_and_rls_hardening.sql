-- =============================================================================
--  NEXMINE — Migration 0004: Complete Database Permissions, Grants & RLS Hardening
-- =============================================================================
--  Root cause fixed:
--    Migrations 0001–0003 created tables and enabled RLS without explicit
--    PostgreSQL schema/table/sequence/function GRANTs for `service_role` and
--    `authenticated`. On hardened or fresh Supabase PostgreSQL instances,
--    BYPASSRLS alone does NOT bypass missing table privileges, causing:
--      - "permission denied for table users"
--      - "permission denied for table referrals"
--
--  Security model enforced (idempotent & repeatable):
--    1. RLS remains ENABLED on all 21 application tables.
--    2. `service_role` (server-side API & cron only) receives explicit CRUD,
--       sequence, view, and RPC EXECUTE privileges.
--    3. `anon` and `public` receive ZERO privileges on private/admin/write paths.
--    4. `authenticated` receives SELECT-only privileges on own rows and safe
--       catalog views — NEVER direct INSERT/UPDATE/DELETE (balances, referrals,
--       rewards, and withdrawals mutate exclusively through the backend API).
--    5. Admin/internal tables are strictly `service_role` only.
--    6. All SECURITY DEFINER RPC functions pin `search_path = public, pg_temp`
--       and restrict EXECUTE strictly to `service_role`.
-- =============================================================================

-- ── 1. Schema privileges ─────────────────────────────────────────────────────
grant usage on schema public to service_role, authenticated;

-- ── 2. Reset broad default grants on existing public tables & sequences ──────
revoke all on table public.users                   from public, anon, authenticated;
revoke all on table public.mining_sessions         from public, anon, authenticated;
revoke all on table public.slot_spins              from public, anon, authenticated;
revoke all on table public.dice_rolls              from public, anon, authenticated;
revoke all on table public.tasks_completed         from public, anon, authenticated;
revoke all on table public.referrals               from public, anon, authenticated;
revoke all on table public.withdrawals             from public, anon, authenticated;
revoke all on table public.shop_purchases          from public, anon, authenticated;
revoke all on table public.activity_feed           from public, anon, authenticated;
revoke all on table public.app_config              from public, anon, authenticated;
revoke all on table public.tasks                   from public, anon, authenticated;
revoke all on table public.shop_tiers              from public, anon, authenticated;
revoke all on table public.streak_claims           from public, anon, authenticated;
revoke all on table public.milestone_claims        from public, anon, authenticated;
revoke all on table public.ledger_transactions     from public, anon, authenticated;
revoke all on table public.idempotency_keys        from public, anon, authenticated;
revoke all on table public.admin_users             from public, anon, authenticated;
revoke all on table public.admin_audit_logs        from public, anon, authenticated;
revoke all on table public.announcements           from public, anon, authenticated;
revoke all on table public.announcement_deliveries from public, anon, authenticated;
revoke all on table public.ad_events               from public, anon, authenticated;

revoke all on all sequences in schema public from public, anon, authenticated;

-- ── 3. Explicit full backend privileges for service_role on ALL 21 tables ────
grant select, insert, update, delete on table
  public.users,
  public.mining_sessions,
  public.slot_spins,
  public.dice_rolls,
  public.tasks_completed,
  public.referrals,
  public.withdrawals,
  public.shop_purchases,
  public.activity_feed,
  public.app_config,
  public.tasks,
  public.shop_tiers,
  public.streak_claims,
  public.milestone_claims,
  public.ledger_transactions,
  public.idempotency_keys,
  public.admin_users,
  public.admin_audit_logs,
  public.announcements,
  public.announcement_deliveries,
  public.ad_events
to service_role;

grant usage, select, update on all sequences in schema public to service_role;

-- Future-proof: ensure tables/sequences created by subsequent migrations grant service_role
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public
  grant usage, select, update on sequences to service_role;

-- ── 4. Read-only authenticated grants (strictly filtered by RLS below) ───────
-- Per-user private records (SELECT only; zero client INSERT/UPDATE/DELETE)
grant select on table
  public.users,
  public.mining_sessions,
  public.slot_spins,
  public.dice_rolls,
  public.tasks_completed,
  public.referrals,
  public.withdrawals,
  public.shop_purchases,
  public.streak_claims,
  public.milestone_claims,
  public.ledger_transactions
to authenticated;

-- Safe shared catalog / feed tables (SELECT only)
grant select on table
  public.activity_feed,
  public.tasks,
  public.shop_tiers,
  public.announcements
to authenticated;

-- Note: admin_users, admin_audit_logs, announcement_deliveries,
-- idempotency_keys, app_config, and ad_events remain STRICTLY service_role-only.

-- ── 5. Safe public leaderboard view (no PII or financial balances) ───────────
create or replace view public.leaderboard_public as
  select
    id,
    coalesce(nullif(username, ''), nullif(first_name, ''), 'Miner') as display_name,
    photo_url,
    mining_power,
    daily_rate
  from public.users
  where status = 'active'
  order by mining_power desc
  limit 100;

revoke all on public.leaderboard_public from public, anon;
grant select on public.leaderboard_public to authenticated, service_role;

-- ── 6. Re-affirm RLS is ENABLED on every single table ────────────────────────
alter table public.users                   enable row level security;
alter table public.mining_sessions         enable row level security;
alter table public.slot_spins              enable row level security;
alter table public.dice_rolls              enable row level security;
alter table public.tasks_completed         enable row level security;
alter table public.referrals               enable row level security;
alter table public.withdrawals             enable row level security;
alter table public.shop_purchases          enable row level security;
alter table public.activity_feed           enable row level security;
alter table public.app_config              enable row level security;
alter table public.tasks                   enable row level security;
alter table public.shop_tiers              enable row level security;
alter table public.streak_claims           enable row level security;
alter table public.milestone_claims        enable row level security;
alter table public.ledger_transactions     enable row level security;
alter table public.idempotency_keys        enable row level security;
alter table public.admin_users             enable row level security;
alter table public.admin_audit_logs        enable row level security;
alter table public.announcements           enable row level security;
alter table public.announcement_deliveries enable row level security;
alter table public.ad_events               enable row level security;

-- ── 7. Strict RLS policies scoped explicitly TO authenticated ────────────────
-- Remove any permissive legacy policies
drop policy if exists "users_select_all_authed"    on public.users;
drop policy if exists "users_update_own"           on public.users;
drop policy if exists "users_select_own"           on public.users;
create policy "users_select_own" on public.users
  for select to authenticated
  using ( id = auth.uid() );

drop policy if exists "mining_select_own"          on public.mining_sessions;
create policy "mining_select_own" on public.mining_sessions
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "slots_select_own"           on public.slot_spins;
create policy "slots_select_own" on public.slot_spins
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "dice_select_own"            on public.dice_rolls;
create policy "dice_select_own" on public.dice_rolls
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "tasks_completed_select_own" on public.tasks_completed;
create policy "tasks_completed_select_own" on public.tasks_completed
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "referrals_select_own"       on public.referrals;
create policy "referrals_select_own" on public.referrals
  for select to authenticated
  using ( referrer_id = auth.uid() or referred_id = auth.uid() );

drop policy if exists "withdrawals_select_own"     on public.withdrawals;
create policy "withdrawals_select_own" on public.withdrawals
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "shop_purchases_select_own"  on public.shop_purchases;
create policy "shop_purchases_select_own" on public.shop_purchases
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "streak_claims_select_own"   on public.streak_claims;
create policy "streak_claims_select_own" on public.streak_claims
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "milestone_claims_select_own" on public.milestone_claims;
create policy "milestone_claims_select_own" on public.milestone_claims
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "ledger_select_own"          on public.ledger_transactions;
create policy "ledger_select_own" on public.ledger_transactions
  for select to authenticated
  using ( user_id = auth.uid() );

drop policy if exists "activity_feed_select_authed" on public.activity_feed;
create policy "activity_feed_select_authed" on public.activity_feed
  for select to authenticated
  using ( true );

drop policy if exists "tasks_select_active"        on public.tasks;
create policy "tasks_select_active" on public.tasks
  for select to authenticated
  using ( active = true );

drop policy if exists "shop_tiers_select_active"   on public.shop_tiers;
create policy "shop_tiers_select_active" on public.shop_tiers
  for select to authenticated
  using ( active = true );

drop policy if exists "announcements_select_sent"  on public.announcements;
create policy "announcements_select_sent" on public.announcements
  for select to authenticated
  using ( status = 'sent' and channel in ('in_app','both') );

-- ── 8. Atomic economy RPCs with safe search_path & service_role-only EXECUTE ─
create or replace function public.increment_user_nova(p_user_id uuid, p_amount bigint)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_balance bigint;
begin
  update public.users
     set nova = nova + p_amount
   where id = p_user_id
   returning nova into new_balance;

  if new_balance is null then
    raise exception 'User % not found', p_user_id;
  end if;

  return new_balance;
end;
$$;

create or replace function public.atomic_credit_user_ton(p_user_id uuid, p_amount numeric)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_balance numeric(20,9);
begin
  if p_amount <= 0 then
    raise exception 'Credit amount must be positive';
  end if;

  update public.users
     set ton_balance = round((ton_balance + p_amount)::numeric, 9)
   where id = p_user_id
   returning ton_balance into new_balance;

  if new_balance is null then
    raise exception 'User % not found', p_user_id;
  end if;

  return new_balance;
end;
$$;

create or replace function public.atomic_swap_hashes_to_ton(
  p_user_id uuid,
  p_hashes  numeric,
  p_rate    numeric
)
returns table(new_hashes numeric, new_ton numeric, ton_out numeric)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ton_out numeric(20,9);
begin
  if p_hashes <= 0 then
    raise exception 'Invalid swap amount';
  end if;
  v_ton_out := round((p_hashes * p_rate)::numeric, 8);

  update public.users
     set hashes = hashes - p_hashes,
         ton_balance = ton_balance + v_ton_out
   where id = p_user_id
     and hashes >= p_hashes
     and status = 'active'
  returning hashes, ton_balance into new_hashes, new_ton;

  if not found then
    raise exception 'Insufficient hashes or inactive account';
  end if;

  ton_out := v_ton_out;
  return next;
end;
$$;

create or replace function public.atomic_request_withdrawal(
  p_user_id uuid,
  p_amount  numeric,
  p_wallet  text,
  p_idem    text default null
)
returns table(withdrawal_id uuid, new_ton numeric)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_amount <= 0 then
    raise exception 'Invalid withdrawal amount';
  end if;

  update public.users
     set ton_balance = ton_balance - p_amount
   where id = p_user_id
     and ton_balance >= p_amount
     and status = 'active'
  returning ton_balance into new_ton;

  if not found then
    raise exception 'Insufficient TON balance or inactive account';
  end if;

  insert into public.withdrawals (user_id, amount_ton, wallet_address, status, idempotency_key)
  values (p_user_id, p_amount, p_wallet, 'pending', p_idem)
  returning id into withdrawal_id;

  return next;
end;
$$;

revoke all on function public.increment_user_nova(uuid, bigint) from public, anon, authenticated;
grant execute on function public.increment_user_nova(uuid, bigint) to service_role;

revoke all on function public.atomic_credit_user_ton(uuid, numeric) from public, anon, authenticated;
grant execute on function public.atomic_credit_user_ton(uuid, numeric) to service_role;

revoke all on function public.atomic_swap_hashes_to_ton(uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function public.atomic_swap_hashes_to_ton(uuid, numeric, numeric) to service_role;

revoke all on function public.atomic_request_withdrawal(uuid, numeric, text, text) from public, anon, authenticated;
grant execute on function public.atomic_request_withdrawal(uuid, numeric, text, text) to service_role;
