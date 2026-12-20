-- =============================================================================
--  NEXMINE — Migration 0002: Complete Production Schema, Ledger, RBAC & RLS
--  Backward-conscious upgrade from 0001_init.sql
-- =============================================================================

-- ── 1. Extend public.users with missing & moderation fields ──────────────────
alter table public.users
  add column if not exists gift_claimed         boolean     not null default false,
  add column if not exists status               text        not null default 'active'
                                                 check (status in ('active','suspended','banned')),
  add column if not exists restriction_reason   text,
  add column if not exists internal_notes       text,
  add column if not exists notified_mining_at   timestamptz,
  add column if not exists notified_inactive_at timestamptz,
  add column if not exists notifications_muted  boolean     not null default false,
  add column if not exists bot_blocked          boolean     not null default false,
  add column if not exists is_premium           boolean     not null default false;

create index if not exists users_status_idx on public.users (status);

-- ── 2. Extend public.referrals with monthly tracking ─────────────────────────
alter table public.referrals
  add column if not exists month_key            text,
  add column if not exists nova_earned          bigint      not null default 0,
  add column if not exists ton_earned           numeric(20,9) not null default 0,
  add column if not exists flagged_abuse        boolean     not null default false;

-- ── 3. Missing core tables referenced by the API ─────────────────────────────
create table if not exists public.app_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.tasks (
  id          text primary key,
  label       text not null,
  description text,
  reward      bigint not null default 0 check (reward >= 0),
  action      text not null default 'Claim',
  url         text,
  category    text not null default 'community',
  active      boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

create table if not exists public.shop_tiers (
  id          text primary key,
  label       text not null,
  nova_power  bigint not null check (nova_power > 0),
  price_ton   numeric(20,9) not null check (price_ton > 0),
  daily_ton   numeric(20,9) not null default 0,
  month_ton   numeric(20,9) not null default 0,
  hot         boolean not null default false,
  active      boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.streak_claims (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users(id) on delete cascade,
  month      text not null,
  day        smallint not null check (day between 1 and 31),
  nova_award bigint not null default 0,
  ton_award  numeric(20,9) not null default 0,
  claimed_at timestamptz not null default now(),
  unique (user_id, month, day)
);
create index if not exists streak_claims_user_month_idx on public.streak_claims (user_id, month);

create table if not exists public.milestone_claims (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users(id) on delete cascade,
  milestone  integer not null check (milestone > 0),
  nova_award bigint not null default 0,
  claimed_at timestamptz not null default now(),
  unique (user_id, milestone)
);

-- ── 4. Extend shop_purchases & withdrawals for TON verification & audit ──────
alter table public.shop_purchases
  add column if not exists verification_status text not null default 'pending_verification'
                                                check (verification_status in ('unconfigured','pending_verification','verified','failed','manual_approved')),
  add column if not exists sender_address      text,
  add column if not exists destination_address text,
  add column if not exists verified_amount_ton numeric(20,9),
  add column if not exists verified_at         timestamptz,
  add column if not exists verification_note   text,
  add column if not exists processed_by        uuid;

alter table public.withdrawals
  add column if not exists processed_by        uuid,
  add column if not exists idempotency_key     text;

create unique index if not exists withdrawals_idempotency_uniq
  on public.withdrawals (user_id, idempotency_key) where idempotency_key is not null;

-- ── 5. Immutable Financial Ledger ────────────────────────────────────────────
create table if not exists public.ledger_transactions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid references public.users(id) on delete set null,
  asset            text not null check (asset in ('NOVA','HASHES','TON')),
  amount           numeric(20,9) not null, -- positive credit, negative debit
  balance_after    numeric(20,9),
  tx_type          text not null check (tx_type in (
                     'welcome_bonus','mining_claim','referral_bonus','referral_milestone',
                     'streak_reward','slot_win','dice_roll','task_reward','swap_debit','swap_credit',
                     'shop_purchase','deposit_ton','withdraw_debit','withdraw_refund',
                     'ad_reward','admin_adjustment'
                   )),
  reference_type   text,
  reference_id     text,
  idempotency_key  text,
  description      text,
  actor_admin_id   uuid,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index if not exists ledger_user_created_idx on public.ledger_transactions (user_id, created_at desc);
create index if not exists ledger_type_created_idx on public.ledger_transactions (tx_type, created_at desc);
create unique index if not exists ledger_idempotency_uniq
  on public.ledger_transactions (idempotency_key) where idempotency_key is not null;

-- ── 6. Idempotency Keys ──────────────────────────────────────────────────────
create table if not exists public.idempotency_keys (
  key           text primary key,
  user_id       uuid references public.users(id) on delete cascade,
  scope         text not null,
  status_code   integer not null,
  response_body jsonb not null,
  created_at    timestamptz not null default now()
);
create index if not exists idempotency_created_idx on public.idempotency_keys (created_at);

-- ── 7. Admin RBAC, Sessions & Audit Logs ─────────────────────────────────────
create table if not exists public.admin_users (
  id            uuid primary key default gen_random_uuid(),
  email         text unique not null,
  display_name  text not null,
  password_hash text not null, -- scrypt salt:hash
  role          text not null default 'admin' check (role in ('owner','admin','moderator')),
  permissions   jsonb not null default '["overview","users","mining","referrals","withdrawals","payments","shop","rewards","announcements","analytics"]'::jsonb,
  active        boolean not null default true,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.admin_audit_logs (
  id             uuid primary key default gen_random_uuid(),
  admin_id       uuid references public.admin_users(id) on delete set null,
  admin_email    text,
  action         text not null,
  target_type    text,
  target_id      text,
  before_state   jsonb,
  after_state    jsonb,
  note           text,
  ip_address     text,
  created_at     timestamptz not null default now()
);
create index if not exists admin_audit_created_idx on public.admin_audit_logs (created_at desc);
create index if not exists admin_audit_target_idx  on public.admin_audit_logs (target_type, target_id);

-- ── 8. Announcements & Broadcast Deliveries ──────────────────────────────────
create table if not exists public.announcements (
  id              uuid primary key default gen_random_uuid(),
  title           text not null,
  body            text not null,
  audience        text not null default 'all' check (audience in ('all','active_miners','high_power','new_users')),
  channel         text not null default 'both' check (channel in ('in_app','telegram','both')),
  status          text not null default 'draft' check (status in ('draft','sending','sent','failed')),
  sent_count      integer not null default 0,
  failed_count    integer not null default 0,
  blocked_count   integer not null default 0,
  pinned          boolean not null default false,
  created_by      uuid references public.admin_users(id) on delete set null,
  sent_at         timestamptz,
  created_at      timestamptz not null default now()
);

create table if not exists public.announcement_deliveries (
  id              uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  user_id         uuid references public.users(id) on delete cascade,
  status          text not null check (status in ('sent','failed','blocked')),
  error_message   text,
  delivered_at    timestamptz not null default now(),
  unique (announcement_id, user_id)
);

-- ── 9. Provider-Ready Rewarded Ad Events ─────────────────────────────────────
create table if not exists public.ad_events (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.users(id) on delete cascade,
  provider       text not null,
  placement      text not null,
  nonce          text unique not null,
  status         text not null default 'started' check (status in ('started','completed','rewarded','rejected')),
  reward_nova    bigint not null default 0,
  created_at     timestamptz not null default now(),
  completed_at   timestamptz
);
create index if not exists ad_events_user_idx on public.ad_events (user_id, created_at desc);

-- ── 10. Atomic Economy RPC Functions (PostgreSQL service_role only) ──────────
create or replace function public.atomic_swap_hashes_to_ton(
  p_user_id uuid,
  p_hashes  numeric,
  p_rate    numeric
)
returns table(new_hashes numeric, new_ton numeric, ton_out numeric)
language plpgsql
security definer
set search_path = public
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

revoke all on function public.atomic_swap_hashes_to_ton(uuid, numeric, numeric) from public;
grant execute on function public.atomic_swap_hashes_to_ton(uuid, numeric, numeric) to service_role;

create or replace function public.atomic_request_withdrawal(
  p_user_id uuid,
  p_amount  numeric,
  p_wallet  text,
  p_idem    text default null
)
returns table(withdrawal_id uuid, new_ton numeric)
language plpgsql
security definer
set search_path = public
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

revoke all on function public.atomic_request_withdrawal(uuid, numeric, text, text) from public;
grant execute on function public.atomic_request_withdrawal(uuid, numeric, text, text) to service_role;

-- ── 11. Safe Public Leaderboard View (no private PII or balances) ────────────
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

-- ── 12. Harden Row Level Security (CRITICAL FIX) ─────────────────────────────
-- Revoke direct client UPDATE on public.users (balances MUST only change via server API)
drop policy if exists "users_update_own" on public.users;
drop policy if exists "users_select_all_authed" on public.users;

drop policy if exists "users_select_own" on public.users;
create policy "users_select_own" on public.users
  for select using ( id = auth.uid() );

-- Enable RLS on all new tables (default deny for anon/authenticated; API uses service_role)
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

drop policy if exists "streak_claims_select_own" on public.streak_claims;
create policy "streak_claims_select_own" on public.streak_claims
  for select using ( user_id = auth.uid() );

drop policy if exists "milestone_claims_select_own" on public.milestone_claims;
create policy "milestone_claims_select_own" on public.milestone_claims
  for select using ( user_id = auth.uid() );

drop policy if exists "ledger_select_own" on public.ledger_transactions;
create policy "ledger_select_own" on public.ledger_transactions
  for select using ( user_id = auth.uid() );

drop policy if exists "tasks_select_active" on public.tasks;
create policy "tasks_select_active" on public.tasks
  for select using ( active = true );

drop policy if exists "shop_tiers_select_active" on public.shop_tiers;
create policy "shop_tiers_select_active" on public.shop_tiers
  for select using ( active = true );

drop policy if exists "announcements_select_sent" on public.announcements;
create policy "announcements_select_sent" on public.announcements
  for select using ( status = 'sent' and channel in ('in_app','both') );

-- ── 13. Seed Default Platform Config & Tiers (idempotent) ────────────────────
insert into public.app_config (key, value) values
  ('platform_name', '"NEXMINE"'),
  ('tagline', '"Mine. Earn. Grow."'),
  ('bot_username', '"GetNexMineBot"'),
  ('maintenance_mode', 'false'),
  ('maintenance_message', '"NEXMINE is undergoing scheduled maintenance. Please check back shortly."'),
  ('mining_enabled', 'true'),
  ('mining_session_hours', '24'),
  ('mining_nova_per_claim', '1300'),
  ('mining_base_rate_multiplier', '1'),
  ('games_slots_enabled', 'true'),
  ('games_dice_enabled', 'true'),
  ('games_max_daily_slot_spins', '20'),
  ('swap_enabled', 'true'),
  ('swap_hash_to_ton_rate', '11.5054'),
  ('welcome_ton', '1.5'),
  ('referral_ton', '0.005'),
  ('referral_nova', '0'),
  ('referral_active_days_required', '10'),
  ('min_withdraw_ton', '2.0'),
  ('withdraw_required_refs', '5'),
  ('withdrawals_enabled', 'true'),
  ('ads_enabled', 'false'),
  ('ad_provider', '"unconfigured"'),
  ('ad_reward_nova', '25'),
  ('ad_daily_cap', '5'),
  ('ad_triggers', '{"start_mining":false,"collect_mining":false,"spin_slot":false,"dice_roll":false}')
on conflict (key) do nothing;

insert into public.shop_tiers (id, label, nova_power, price_ton, daily_ton, month_ton, hot, active, sort_order) values
  ('tier_1k',    '1K',    1000,    0.5,  0.00200, 0.06000, false, true, 1),
  ('tier_10k',   '10K',   10000,   1.0,  0.00231, 0.06930, false, true, 2),
  ('tier_100k',  '100K',  100000,  3.0,  0.00347, 0.10410, true,  true, 3),
  ('tier_500k',  '500K',  500000,  8.0,  0.00463, 0.13890, false, true, 4),
  ('tier_1_25m', '1.25M', 1250000, 20.0, 0.00694, 0.20820, false, true, 5),
  ('tier_8_75m', '8.75M', 8750000, 80.0, 0.04861, 1.45830, false, true, 6)
on conflict (id) do nothing;

insert into public.tasks (id, label, description, reward, action, url, category, active, sort_order) values
  ('join_channel', 'Join NEXMINE Announcements', 'Stay updated on mining boosts and platform news.', 500, 'Join', 'https://t.me/GetNexMineBot', 'community', true, 1),
  ('join_chat', 'Join Community Group', 'Connect with active NEXMINE miners.', 500, 'Join', 'https://t.me/GetNexMineBot', 'community', true, 2),
  ('start_partner_alpha', 'Explore Partner Channel', 'Check out our ecosystem partner update.', 1000, 'Open', 'https://t.me/GetNexMineBot', 'partner', true, 3),
  ('start_partner_beta', 'Share Your Invite Link', 'Invite friends using your referral link in Friends.', 500, 'Claim', 'https://t.me/GetNexMineBot', 'growth', true, 4)
on conflict (id) do nothing;
