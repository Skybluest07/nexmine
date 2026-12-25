-- =============================================================================
--  NEXMINE — Migration 0007: In-App Notifications, Durable Notification Queue,
--  Telegram Webhook Update Deduplication, and Mining Session Snapshots.
--  Strictly additive, idempotent, and safe — preserves all existing customer data.
-- =============================================================================

-- ── 1. Historical snapshots on public.mining_sessions ────────────────────────
alter table public.mining_sessions
  add column if not exists session_hours            numeric(8,2),
  add column if not exists power_snapshot           bigint,
  add column if not exists base_power_snapshot      bigint,
  add column if not exists purchased_power_snapshot bigint,
  add column if not exists bonus_power_snapshot     bigint,
  add column if not exists multiplier_snapshot      numeric(10,4),
  add column if not exists swap_rate_snapshot       numeric(16,6),
  add column if not exists estimated_hashes         numeric(20,8),
  add column if not exists nova_earned              bigint;

-- ── 2. Fine-grained notification preferences on public.users ─────────────────
alter table public.users
  add column if not exists notify_mining_ready  boolean not null default true,
  add column if not exists notify_referrals     boolean not null default true,
  add column if not exists notify_tasks         boolean not null default true,
  add column if not exists notify_payments      boolean not null default true,
  add column if not exists notify_announcements boolean not null default true,
  add column if not exists bot_deactivated      boolean not null default false;

-- ── 3. Task verification metadata ────────────────────────────────────────────
alter table public.tasks
  add column if not exists verification_type text,
  add column if not exists verification_note text;

-- ── 4. In-app Notification Center table ──────────────────────────────────────
create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users(id) on delete cascade,
  category   text not null default 'system', -- mining | referral | task | rank | payment | announcement | warning | system
  title      text not null,
  body       text not null,
  metadata   jsonb not null default '{}'::jsonb,
  dedupe_key text,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

create index if not exists notifications_user_unread_idx
  on public.notifications (user_id)
  where read_at is null;

create unique index if not exists notifications_dedupe_key_uniq
  on public.notifications (user_id, dedupe_key)
  where dedupe_key is not null;

-- ── 5. Durable Telegram Notification Jobs Queue ──────────────────────────────
create table if not exists public.notification_jobs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid references public.users(id) on delete cascade,
  telegram_id    bigint,
  channel        text not null default 'telegram', -- telegram | broadcast
  category       text not null default 'system',
  title          text not null,
  body           text not null,
  metadata       jsonb not null default '{}'::jsonb,
  dedupe_key     text,
  status         text not null default 'pending', -- pending | processing | sent | failed | blocked | skipped
  attempts       integer not null default 0,
  max_attempts   integer not null default 4,
  next_run_at    timestamptz not null default now(),
  locked_at      timestamptz,
  last_error     text,
  sent_at        timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists notification_jobs_due_idx
  on public.notification_jobs (status, next_run_at asc)
  where status in ('pending', 'processing');

create unique index if not exists notification_jobs_dedupe_key_uniq
  on public.notification_jobs (dedupe_key)
  where dedupe_key is not null;

-- ── 6. Telegram webhook update deduplication ─────────────────────────────────
create table if not exists public.telegram_processed_updates (
  update_id    bigint primary key,
  processed_at timestamptz not null default now()
);

-- ── 7. Deduplicate announcement deliveries across restarts ───────────────────
create unique index if not exists announcement_deliveries_ann_user_uniq
  on public.announcement_deliveries (announcement_id, user_id);

-- ── 8. Row-Level Security & service_role privileges ──────────────────────────
alter table public.notifications enable row level security;
alter table public.notification_jobs enable row level security;
alter table public.telegram_processed_updates enable row level security;

revoke all on table public.notifications from public, anon, authenticated;
revoke all on table public.notification_jobs from public, anon, authenticated;
revoke all on table public.telegram_processed_updates from public, anon, authenticated;

grant select, insert, update, delete on table
  public.notifications,
  public.notification_jobs,
  public.telegram_processed_updates
to service_role;

grant select, update on table public.notifications to authenticated;

drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own
  on public.notifications
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own
  on public.notifications
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
