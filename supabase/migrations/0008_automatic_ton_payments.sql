-- 0008_automatic_ton_payments.sql
-- Additive, idempotent migration replacing manual TON tx hash submission with
-- server-authoritative purchase intents, durable TON Center polling checkpoints,
-- replay-proof processed transaction ledger, and atomic order fulfillment RPC.
-- Preserves ALL existing users, balances, confirmed purchases, and legacy history.

-- 1. Extend public.shop_purchases for automatic purchase intents
alter table public.shop_purchases
  alter column tx_hash drop not null;

alter table public.shop_purchases
  add column if not exists payment_reference text,
  add column if not exists expected_destination text,
  add column if not exists expected_amount_nano bigint,
  add column if not exists expires_at timestamptz,
  add column if not exists payment_status text not null default 'awaiting_payment',
  add column if not exists submitted_boc_hash text,
  add column if not exists submitted_at timestamptz,
  add column if not exists detected_at timestamptz,
  add column if not exists failure_reason text,
  add column if not exists legacy_manual boolean not null default false,
  add column if not exists chain_tx_lt text,
  add column if not exists chain_tx_utime bigint,
  add column if not exists confirmation_attempts integer not null default 0,
  add column if not exists next_check_at timestamptz,
  add column if not exists last_error text,
  add column if not exists updated_at timestamptz not null default now();

-- Preserve pre-existing confirmed purchases cleanly
update public.shop_purchases
set payment_status = 'confirmed',
    updated_at = now()
where status = 'confirmed'
  and payment_reference is null
  and payment_status = 'awaiting_payment';

-- Preserve pre-existing rejected purchases cleanly
update public.shop_purchases
set payment_status = 'failed',
    updated_at = now()
where status = 'rejected'
  and payment_reference is null
  and payment_status = 'awaiting_payment';

-- Quarantine pre-existing legacy pending manual rows without discarding or auto-crediting them
update public.shop_purchases
set legacy_manual = true,
    payment_status = 'legacy_pending',
    updated_at = now()
where status = 'pending'
  and payment_reference is null
  and legacy_manual = false;

-- Unique order reference & replay protection indexes
create unique index if not exists shop_purchases_payment_ref_uniq
  on public.shop_purchases (payment_reference)
  where payment_reference is not null;

create unique index if not exists shop_purchases_chain_tx_uniq
  on public.shop_purchases (chain_tx_hash)
  where chain_tx_hash is not null;

create index if not exists shop_purchases_pending_expires_idx
  on public.shop_purchases (status, payment_status, expires_at)
  where status = 'pending';

create index if not exists shop_purchases_user_created_idx
  on public.shop_purchases (user_id, created_at desc);

-- 2. Processed TON transactions ledger (replay prevention & full audit trail)
create table if not exists public.ton_processed_transactions (
  chain_tx_hash text primary key,
  lt text,
  utime bigint,
  sender_address text,
  destination_address text,
  amount_nano bigint not null default 0,
  comment text,
  order_id uuid references public.shop_purchases(id) on delete set null,
  status text not null check (status in ('matched', 'unmatched', 'failed', 'duplicate', 'expired', 'ignored')),
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  processed_at timestamptz not null default now()
);

create index if not exists ton_processed_tx_order_idx
  on public.ton_processed_transactions (order_id)
  where order_id is not null;

create index if not exists ton_processed_tx_status_idx
  on public.ton_processed_transactions (status, processed_at desc);

-- 3. Durable TON monitoring cursor, backoff & distributed worker lease table
create table if not exists public.ton_sync_state (
  id text primary key,
  wallet_address text,
  last_cursor_lt text,
  last_cursor_hash text,
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  consecutive_failures integer not null default 0,
  next_run_at timestamptz,
  last_error text,
  worker_lock_until timestamptz,
  worker_owner text,
  updated_at timestamptz not null default now()
);

-- 4. Atomic order fulfillment RPC (service_role only, replay-proof, idempotent)
create or replace function public.atomic_fulfill_ton_order(
  p_order_id uuid,
  p_chain_tx_hash text,
  p_chain_tx_lt text default null,
  p_chain_tx_utime bigint default null,
  p_sender_address text default null,
  p_destination_address text default null,
  p_amount_nano bigint default 0,
  p_verified_amount_ton numeric default 0,
  p_comment text default null,
  p_note text default null,
  p_base_power numeric default null,
  p_daily_rate numeric default null
)
returns table (
  user_id uuid,
  tier_id text,
  payment_reference text,
  nova_granted numeric,
  ton_paid numeric,
  verified_amount_ton numeric,
  new_nova numeric,
  new_mining_power numeric,
  new_purchased_power numeric
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.shop_purchases%rowtype;
  v_user public.users%rowtype;
  v_now timestamptz := now();
  v_next_base numeric;
  v_next_purchased numeric;
  v_next_bonus numeric;
  v_next_total numeric;
  v_next_nova numeric;
begin
  if p_chain_tx_hash is null or length(trim(p_chain_tx_hash)) < 16 then
    raise exception 'Invalid canonical chain transaction hash';
  end if;

  -- Lock the purchase order row to serialize concurrent workers
  select *
    into v_order
    from public.shop_purchases
   where id = p_order_id
   for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.status = 'confirmed' then
    raise exception 'Order already confirmed';
  end if;

  if v_order.status <> 'pending' then
    raise exception 'Order is not eligible for fulfillment (status=%)', v_order.status;
  end if;

  if v_order.legacy_manual then
    raise exception 'Legacy manual purchase cannot be auto-fulfilled without explicit reconciliation';
  end if;

  if v_order.expires_at is not null and v_order.expires_at < v_now then
    update public.shop_purchases
       set status = 'expired',
           payment_status = 'expired',
           failure_reason = 'Order expired before on-chain confirmation arrived.',
           updated_at = v_now
     where id = v_order.id;
    raise exception 'Order expired';
  end if;

  if v_order.expected_amount_nano is not null and p_amount_nano < v_order.expected_amount_nano then
    raise exception 'Received amount is below required order total';
  end if;

  -- Lock the buyer row before crediting balances
  select *
    into v_user
    from public.users
   where id = v_order.user_id
   for update;

  if not found then
    raise exception 'Buyer account not found';
  end if;

  -- Record canonical tx hash first; PK uniqueness atomically prevents replay across orders/users
  insert into public.ton_processed_transactions (
    chain_tx_hash,
    lt,
    utime,
    sender_address,
    destination_address,
    amount_nano,
    comment,
    order_id,
    status,
    reason,
    processed_at
  ) values (
    p_chain_tx_hash,
    p_chain_tx_lt,
    p_chain_tx_utime,
    p_sender_address,
    p_destination_address,
    coalesce(p_amount_nano, 0),
    p_comment,
    v_order.id,
    'matched',
    coalesce(p_note, 'Verified on-chain and credited atomically'),
    v_now
  );

  update public.shop_purchases
     set status = 'confirmed',
         payment_status = 'confirmed',
         verification_status = 'verified',
         chain_tx_hash = p_chain_tx_hash,
         chain_tx_lt = p_chain_tx_lt,
         chain_tx_utime = p_chain_tx_utime,
         sender_address = p_sender_address,
         destination_address = p_destination_address,
         verified_amount_ton = p_verified_amount_ton,
         verification_note = coalesce(p_note, 'Automatically confirmed on TON'),
         detected_at = coalesce(v_order.detected_at, v_now),
         verified_at = v_now,
         confirmed_at = v_now,
         failure_reason = null,
         last_error = null,
         updated_at = v_now
   where id = v_order.id;

  v_next_nova := coalesce(v_user.nova, 0) + coalesce(v_order.nova_granted, 0);
  v_next_purchased := coalesce(v_user.purchased_mining_power, 0) + coalesce(v_order.nova_granted, 0);
  v_next_base := greatest(coalesce(v_user.base_mining_power, 1000), coalesce(p_base_power, 1000));
  v_next_bonus := coalesce(v_user.bonus_mining_power, 0);
  v_next_total := v_next_base + v_next_purchased + v_next_bonus;

  update public.users
     set nova = v_next_nova,
         purchased_mining_power = v_next_purchased,
         base_mining_power = v_next_base,
         mining_power = v_next_total,
         daily_rate = coalesce(p_daily_rate, daily_rate)
   where id = v_user.id;

  return query
    select v_order.user_id,
           v_order.tier_id,
           v_order.payment_reference,
           v_order.nova_granted,
           v_order.ton_paid,
           p_verified_amount_ton,
           v_next_nova,
           v_next_total,
           v_next_purchased;
end;
$$;

-- 5. Security hardening: RLS + service_role-only privileges
alter table public.ton_processed_transactions enable row level security;
alter table public.ton_sync_state enable row level security;

revoke all on table public.ton_processed_transactions from public, anon, authenticated;
revoke all on table public.ton_sync_state from public, anon, authenticated;
grant all on table public.ton_processed_transactions to service_role;
grant all on table public.ton_sync_state to service_role;

revoke all on function public.atomic_fulfill_ton_order(
  uuid, text, text, bigint, text, text, bigint, numeric, text, text, numeric, numeric
) from public, anon, authenticated;
grant execute on function public.atomic_fulfill_ton_order(
  uuid, text, text, bigint, text, text, bigint, numeric, text, text, numeric, numeric
) to service_role;
