-- =============================================================================
--  NEXMINE — Migration 0006: Security Definer search_path & Explicit Privilege Hardening
--  Safe, additive, idempotent migration — preserves all existing data and API behavior.
--  Note: API server queries leaderboard_public using service_role, not anon.
-- =============================================================================

-- ── 1. Pin safe search_path = public, pg_temp on all RPCs introduced in 0005 ─
alter function public.atomic_credit_user_ton(uuid, numeric)
  set search_path = public, pg_temp;

alter function public.atomic_claim_mining_session(uuid, uuid, numeric, bigint, bigint, numeric)
  set search_path = public, pg_temp;

alter function public.atomic_claim_streak(uuid, text, smallint, bigint, numeric)
  set search_path = public, pg_temp;

alter function public.atomic_confirm_shop_purchase(uuid, uuid, text, text, bigint, numeric)
  set search_path = public, pg_temp;

alter function public.atomic_reject_withdrawal_refund(uuid, uuid, text)
  set search_path = public, pg_temp;

alter function public.atomic_adjust_user_balance(uuid, text, numeric, bigint)
  set search_path = public, pg_temp;

alter function public.atomic_reward_ad_event(uuid)
  set search_path = public, pg_temp;

alter function public.admin_overview_aggregates()
  set search_path = public, pg_temp;

alter function public.admin_analytics_aggregates()
  set search_path = public, pg_temp;

-- ── 2. Explicitly revoke EXECUTE from public, anon, and authenticated ────────
-- Only service_role (the NEXMINE API server) may invoke these privileged RPCs.
revoke all on function public.atomic_credit_user_ton(uuid, numeric) from public, anon, authenticated;
grant execute on function public.atomic_credit_user_ton(uuid, numeric) to service_role;

revoke all on function public.atomic_claim_mining_session(uuid, uuid, numeric, bigint, bigint, numeric) from public, anon, authenticated;
grant execute on function public.atomic_claim_mining_session(uuid, uuid, numeric, bigint, bigint, numeric) to service_role;

revoke all on function public.atomic_claim_streak(uuid, text, smallint, bigint, numeric) from public, anon, authenticated;
grant execute on function public.atomic_claim_streak(uuid, text, smallint, bigint, numeric) to service_role;

revoke all on function public.atomic_confirm_shop_purchase(uuid, uuid, text, text, bigint, numeric) from public, anon, authenticated;
grant execute on function public.atomic_confirm_shop_purchase(uuid, uuid, text, text, bigint, numeric) to service_role;

revoke all on function public.atomic_reject_withdrawal_refund(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.atomic_reject_withdrawal_refund(uuid, uuid, text) to service_role;

revoke all on function public.atomic_adjust_user_balance(uuid, text, numeric, bigint) from public, anon, authenticated;
grant execute on function public.atomic_adjust_user_balance(uuid, text, numeric, bigint) to service_role;

revoke all on function public.atomic_reward_ad_event(uuid) from public, anon, authenticated;
grant execute on function public.atomic_reward_ad_event(uuid) to service_role;

revoke all on function public.admin_overview_aggregates() from public, anon, authenticated;
grant execute on function public.admin_overview_aggregates() to service_role;

revoke all on function public.admin_analytics_aggregates() from public, anon, authenticated;
grant execute on function public.admin_analytics_aggregates() to service_role;

-- ── 3. Align leaderboard_public privileges with migration 0004 hardening ─────
revoke all on public.leaderboard_public from anon;
grant select on public.leaderboard_public to authenticated, service_role;
