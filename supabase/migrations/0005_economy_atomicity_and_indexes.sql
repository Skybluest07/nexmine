-- =============================================================================
--  NEXMINE — Migration 0005: Economy Separation, Atomic RPCs, Replay Locks & Indexes
--  Safe, additive, repeatable migration — NEVER deletes customer data.
-- =============================================================================

-- ── 1. Separate mining power components on public.users ──────────────────────
alter table public.users
  add column if not exists base_mining_power      bigint not null default 1000,
  add column if not exists purchased_mining_power bigint not null default 0,
  add column if not exists bonus_mining_power     bigint not null default 0;

-- Backfill safely from existing nova & mining_power without erasing upgrades
update public.users
set
  base_mining_power = case
    when coalesce(nova, 0) >= 1000000 then 50000
    when coalesce(nova, 0) >= 500000  then 25000
    when coalesce(nova, 0) >= 100000  then 10000
    when coalesce(nova, 0) >= 10000   then 5000
    when coalesce(nova, 0) >= 1000    then 2000
    else 1000
  end
where base_mining_power = 1000 and coalesce(nova, 0) >= 1000;

update public.users
set
  purchased_mining_power = greatest(0, coalesce(mining_power, 1000) - coalesce(base_mining_power, 1000))
where purchased_mining_power = 0
  and coalesce(mining_power, 1000) > coalesce(base_mining_power, 1000);

-- ── 2. Canonical on-chain transaction hash & replay protection ───────────────
alter table public.shop_purchases
  add column if not exists chain_tx_hash text;

create unique index if not exists shop_purchases_chain_tx_uniq
  on public.shop_purchases (chain_tx_hash)
  where chain_tx_hash is not null;

-- Optional Telegram channel verification metadata for tasks
alter table public.tasks
  add column if not exists verify_chat_id text;

-- ── 3. Performance & uniqueness indexes ──────────────────────────────────────
create unique index if not exists dice_rolls_user_utc_day_uniq
  on public.dice_rolls (user_id, ((rolled_at at time zone 'UTC')::date));

create index if not exists slot_spins_user_spun_idx
  on public.slot_spins (user_id, spun_at desc);

create index if not exists mining_sessions_user_started_idx
  on public.mining_sessions (user_id, started_at desc);

create index if not exists mining_sessions_active_idx
  on public.mining_sessions (user_id)
  where claimed_at is null;

create index if not exists referrals_status_flagged_idx
  on public.referrals (referrer_id, status, flagged_abuse);

create index if not exists withdrawals_status_requested_idx
  on public.withdrawals (status, requested_at desc);

create index if not exists shop_purchases_status_created_idx
  on public.shop_purchases (status, created_at desc);

-- Ensure only one unclaimed mining session per user at DB level
create unique index if not exists mining_sessions_single_active_uniq
  on public.mining_sessions (user_id)
  where claimed_at is null;

-- ── 4. Atomic helper: ensure atomic_credit_user_ton exists ───────────────────
create or replace function public.atomic_credit_user_ton(
  p_user_id uuid,
  p_amount  numeric
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_ton numeric(20,9);
begin
  if p_amount <= 0 then
    raise exception 'Credit amount must be positive';
  end if;

  update public.users
     set ton_balance = coalesce(ton_balance, 0) + p_amount
   where id = p_user_id
  returning ton_balance into v_new_ton;

  if not found then
    raise exception 'User not found';
  end if;

  return v_new_ton;
end;
$$;

revoke all on function public.atomic_credit_user_ton(uuid, numeric) from public;
grant execute on function public.atomic_credit_user_ton(uuid, numeric) to service_role;

-- ── 5. Atomic helper: mining claim ───────────────────────────────────────────
create or replace function public.atomic_claim_mining_session(
  p_session_id    uuid,
  p_user_id       uuid,
  p_hashes_earned numeric,
  p_nova_earned   bigint,
  p_base_power    bigint,
  p_daily_rate    numeric
)
returns table(
  new_hashes numeric,
  new_nova bigint,
  new_ton numeric,
  new_mining_power bigint,
  new_base_power bigint,
  new_purchased_power bigint,
  new_bonus_power bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session_id uuid;
begin
  update public.mining_sessions
     set claimed_at = now(),
         hashes_earned = p_hashes_earned
   where id = p_session_id
     and user_id = p_user_id
     and claimed_at is null
  returning id into v_session_id;

  if v_session_id is null then
    raise exception 'Session already claimed or not found';
  end if;

  update public.users
     set hashes = round((coalesce(hashes, 0) + greatest(0, p_hashes_earned))::numeric, 8),
         nova = coalesce(nova, 0) + greatest(0, p_nova_earned),
         base_mining_power = greatest(coalesce(base_mining_power, 1000), greatest(1000, p_base_power)),
         mining_power = greatest(coalesce(base_mining_power, 1000), greatest(1000, p_base_power))
                      + coalesce(purchased_mining_power, 0)
                      + coalesce(bonus_mining_power, 0),
         daily_rate = greatest(0, p_daily_rate)
   where id = p_user_id
  returning
    hashes, nova, ton_balance, mining_power, base_mining_power, purchased_mining_power, bonus_mining_power
  into
    new_hashes, new_nova, new_ton, new_mining_power, new_base_power, new_purchased_power, new_bonus_power;

  if not found then
    raise exception 'User not found';
  end if;

  return next;
end;
$$;

revoke all on function public.atomic_claim_mining_session(uuid, uuid, numeric, bigint, bigint, numeric) from public;
grant execute on function public.atomic_claim_mining_session(uuid, uuid, numeric, bigint, bigint, numeric) to service_role;

-- ── 6. Atomic helper: daily streak claim ─────────────────────────────────────
create or replace function public.atomic_claim_streak(
  p_user_id    uuid,
  p_month      text,
  p_day        smallint,
  p_nova_award bigint,
  p_ton_award  numeric
)
returns table(new_nova bigint, new_ton numeric)
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.streak_claims (user_id, month, day, nova_award, ton_award)
  values (p_user_id, p_month, p_day, greatest(0, p_nova_award), greatest(0, p_ton_award));

  update public.users
     set nova = coalesce(nova, 0) + greatest(0, p_nova_award),
         ton_balance = round((coalesce(ton_balance, 0) + greatest(0, p_ton_award))::numeric, 9)
   where id = p_user_id
  returning nova, ton_balance into new_nova, new_ton;

  if not found then
    raise exception 'User not found';
  end if;

  return next;
end;
$$;

revoke all on function public.atomic_claim_streak(uuid, text, smallint, bigint, numeric) from public;
grant execute on function public.atomic_claim_streak(uuid, text, smallint, bigint, numeric) to service_role;

-- ── 7. Atomic helper: credit verified shop purchase ──────────────────────────
create or replace function public.atomic_confirm_shop_purchase(
  p_purchase_id         uuid,
  p_admin_id            uuid,
  p_verification_status text,
  p_note                text default null,
  p_base_power          bigint default null,
  p_daily_rate          numeric default null
)
returns table(user_id uuid, tier_id text, nova_granted bigint, ton_paid numeric, new_nova bigint, new_mining_power bigint, new_purchased_power bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.shop_purchases%rowtype;
begin
  select * into v_row
    from public.shop_purchases
   where id = p_purchase_id
     and status = 'pending'
     for update;

  if not found then
    raise exception 'Purchase already processed or not found';
  end if;

  update public.shop_purchases
     set status = 'confirmed',
         verification_status = coalesce(p_verification_status, verification_status),
         verification_note = coalesce(p_note, verification_note),
         confirmed_at = now(),
         processed_by = p_admin_id
   where id = p_purchase_id;

  update public.users
     set nova = coalesce(nova, 0) + coalesce(v_row.nova_granted, 0),
         purchased_mining_power = coalesce(purchased_mining_power, 0) + coalesce(v_row.nova_granted, 0),
         base_mining_power = case when p_base_power is not null then greatest(coalesce(base_mining_power, 1000), p_base_power) else coalesce(base_mining_power, 1000) end,
         mining_power = (case when p_base_power is not null then greatest(coalesce(base_mining_power, 1000), p_base_power) else coalesce(base_mining_power, 1000) end)
                      + coalesce(purchased_mining_power, 0) + coalesce(v_row.nova_granted, 0)
                      + coalesce(bonus_mining_power, 0),
         daily_rate = coalesce(p_daily_rate, daily_rate)
   where id = v_row.user_id
  returning nova, mining_power, purchased_mining_power
  into new_nova, new_mining_power, new_purchased_power;

  user_id := v_row.user_id;
  tier_id := v_row.tier_id;
  nova_granted := v_row.nova_granted;
  ton_paid := v_row.ton_paid;
  return next;
end;
$$;

revoke all on function public.atomic_confirm_shop_purchase(uuid, uuid, text, text, bigint, numeric) from public;
grant execute on function public.atomic_confirm_shop_purchase(uuid, uuid, text, text, bigint, numeric) to service_role;

-- ── 8. Atomic helper: reject withdrawal & refund TON ─────────────────────────
create or replace function public.atomic_reject_withdrawal_refund(
  p_withdrawal_id uuid,
  p_admin_id      uuid,
  p_notes         text default null
)
returns table(user_id uuid, amount_ton numeric, new_ton numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.withdrawals%rowtype;
begin
  select * into v_row
    from public.withdrawals
   where id = p_withdrawal_id
     and status = 'pending'
     for update;

  if not found then
    raise exception 'Withdrawal already processed or not found';
  end if;

  update public.withdrawals
     set status = 'rejected',
         notes = p_notes,
         processed_at = now(),
         processed_by = p_admin_id
   where id = p_withdrawal_id;

  update public.users
     set ton_balance = round((coalesce(ton_balance, 0) + coalesce(v_row.amount_ton, 0))::numeric, 9)
   where id = v_row.user_id
  returning ton_balance into new_ton;

  user_id := v_row.user_id;
  amount_ton := v_row.amount_ton;
  return next;
end;
$$;

revoke all on function public.atomic_reject_withdrawal_refund(uuid, uuid, text) from public;
grant execute on function public.atomic_reject_withdrawal_refund(uuid, uuid, text) to service_role;

-- ── 9. Atomic helper: audited admin balance adjustment ───────────────────────
create or replace function public.atomic_adjust_user_balance(
  p_user_id    uuid,
  p_asset      text,
  p_amount     numeric,
  p_base_power bigint default null
)
returns table(
  before_val numeric,
  after_val numeric,
  new_nova bigint,
  new_hashes numeric,
  new_ton numeric,
  new_mining_power bigint,
  new_base_power bigint,
  new_purchased_power bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user public.users%rowtype;
begin
  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'User not found';
  end if;

  if p_asset = 'NOVA' then
    before_val := coalesce(v_user.nova, 0);
    after_val := round((before_val + p_amount)::numeric, 0);
    if after_val < 0 then raise exception 'Adjustment would make NOVA balance negative'; end if;
    update public.users
       set nova = after_val::bigint,
           base_mining_power = coalesce(p_base_power, base_mining_power, 1000),
           mining_power = coalesce(p_base_power, base_mining_power, 1000)
                        + coalesce(purchased_mining_power, 0)
                        + coalesce(bonus_mining_power, 0)
     where id = p_user_id
    returning nova, hashes, ton_balance, mining_power, base_mining_power, purchased_mining_power
    into new_nova, new_hashes, new_ton, new_mining_power, new_base_power, new_purchased_power;
  elsif p_asset = 'HASHES' then
    before_val := coalesce(v_user.hashes, 0);
    after_val := round((before_val + p_amount)::numeric, 8);
    if after_val < 0 then raise exception 'Adjustment would make HASHES balance negative'; end if;
    update public.users
       set hashes = after_val
     where id = p_user_id
    returning nova, hashes, ton_balance, mining_power, base_mining_power, purchased_mining_power
    into new_nova, new_hashes, new_ton, new_mining_power, new_base_power, new_purchased_power;
  elsif p_asset = 'TON' then
    before_val := coalesce(v_user.ton_balance, 0);
    after_val := round((before_val + p_amount)::numeric, 9);
    if after_val < 0 then raise exception 'Adjustment would make TON balance negative'; end if;
    update public.users
       set ton_balance = after_val
     where id = p_user_id
    returning nova, hashes, ton_balance, mining_power, base_mining_power, purchased_mining_power
    into new_nova, new_hashes, new_ton, new_mining_power, new_base_power, new_purchased_power;
  else
    raise exception 'Unsupported asset';
  end if;

  return next;
end;
$$;

revoke all on function public.atomic_adjust_user_balance(uuid, text, numeric, bigint) from public;
grant execute on function public.atomic_adjust_user_balance(uuid, text, numeric, bigint) to service_role;

-- ── 10. Atomic helper: rewarded ad postback credit ───────────────────────────
create or replace function public.atomic_reward_ad_event(
  p_event_id uuid
)
returns table(user_id uuid, reward_nova bigint, new_nova bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_evt public.ad_events%rowtype;
begin
  update public.ad_events
     set status = 'rewarded',
         completed_at = now()
   where id = p_event_id
     and status <> 'rewarded'
  returning * into v_evt;

  if not found then
    raise exception 'Ad event already rewarded or not found';
  end if;

  update public.users
     set nova = coalesce(nova, 0) + greatest(0, coalesce(v_evt.reward_nova, 0))
   where id = v_evt.user_id
  returning nova into new_nova;

  user_id := v_evt.user_id;
  reward_nova := coalesce(v_evt.reward_nova, 0);
  return next;
end;
$$;

revoke all on function public.atomic_reward_ad_event(uuid) from public;
grant execute on function public.atomic_reward_ad_event(uuid) to service_role;

-- ── 11. SQL Aggregates for Admin Overview & Analytics (no full-table RAM scan)
create or replace function public.admin_overview_aggregates()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'totalUsers', (select count(*) from public.users),
    'active24h', (select count(*) from public.users where last_seen_at >= now() - interval '24 hours'),
    'newToday', (select count(*) from public.users where created_at >= now() - interval '24 hours'),
    'newWeek', (select count(*) from public.users where created_at >= now() - interval '7 days'),
    'suspendedCount', (select count(*) from public.users where status <> 'active'),
    'activeSessions', (select count(*) from public.mining_sessions where claimed_at is null),
    'claimedSessions', (select count(*) from public.mining_sessions where claimed_at is not null),
    'totalNovaIssued', coalesce((select sum(amount) from public.ledger_transactions where asset = 'NOVA' and amount > 0), 0),
    'pendingWithdrawalsCount', (select count(*) from public.withdrawals where status = 'pending'),
    'pendingWithdrawalsTon', coalesce((select sum(amount_ton) from public.withdrawals where status = 'pending'), 0),
    'completedWithdrawalsCount', (select count(*) from public.withdrawals where status = 'sent'),
    'completedWithdrawalsTon', coalesce((select sum(amount_ton) from public.withdrawals where status = 'sent'), 0),
    'totalReferrals', (select count(*) from public.referrals),
    'activeReferrals', (select count(*) from public.referrals where status = 'active' and coalesce(flagged_abuse, false) = false),
    'flaggedReferrals', (select count(*) from public.referrals where coalesce(flagged_abuse, false) = true),
    'confirmedDepositsTon', coalesce((select sum(ton_paid) from public.shop_purchases where status = 'confirmed'), 0),
    'confirmedOrdersCount', (select count(*) from public.shop_purchases where status = 'confirmed')
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.admin_overview_aggregates() from public;
grant execute on function public.admin_overview_aggregates() to service_role;

create or replace function public.admin_analytics_aggregates()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_series jsonb;
  v_ledger jsonb;
begin
  select jsonb_agg(row_to_json(t)) into v_series
  from (
    select
      to_char(d::date, 'YYYY-MM-DD') as date,
      (select count(*) from public.users u where (u.created_at at time zone 'UTC')::date = d::date) as signups,
      (select count(*) from public.mining_sessions ms where ms.claimed_at is not null and (ms.claimed_at at time zone 'UTC')::date = d::date) as claims
    from generate_series((now() at time zone 'UTC')::date - 6, (now() at time zone 'UTC')::date, interval '1 day') as d
    order by d asc
  ) t;

  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into v_ledger
  from (
    select
      tx_type as type,
      count(*) as count,
      coalesce(sum(case when asset = 'NOVA' then amount else 0 end), 0) as nova,
      coalesce(sum(case when asset = 'TON' then amount else 0 end), 0) as ton
    from public.ledger_transactions
    group by tx_type
    order by count(*) desc
  ) t;

  return jsonb_build_object(
    'dailySeries', coalesce(v_series, '[]'::jsonb),
    'ledgerByType', v_ledger
  );
end;
$$;

revoke all on function public.admin_analytics_aggregates() from public;
grant execute on function public.admin_analytics_aggregates() to service_role;

-- ── 12. Re-apply explicit service_role table privileges cleanly ──────────────
grant select, insert, update, delete on table
  public.users,
  public.mining_sessions,
  public.slot_spins,
  public.dice_rolls,
  public.tasks,
  public.tasks_completed,
  public.referrals,
  public.milestone_claims,
  public.streak_claims,
  public.withdrawals,
  public.shop_purchases,
  public.shop_tiers,
  public.activity_feed,
  public.ledger_transactions,
  public.idempotency_keys,
  public.admin_users,
  public.admin_audit_logs,
  public.announcements,
  public.announcement_deliveries,
  public.ad_events,
  public.app_config
to service_role;

grant select on public.leaderboard_public to service_role, anon, authenticated;
