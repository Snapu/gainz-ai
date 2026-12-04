-- Migration: Mandatory Pseudonymized Beta Coach Evaluation Logging (ADR-0003 / TICKET-025)
begin;

create table if not exists public.invite_grants (
  user_id text primary key,
  code text not null references public.invite_codes (code),
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  eval_consent_version text,
  eval_consent_at timestamptz
);

create index if not exists idx_invite_grants_code
  on public.invite_grants (code);

alter table public.invite_grants enable row level security;

drop policy if exists "service_role_full_access" on public.invite_grants;
create policy "service_role_full_access"
on public.invite_grants
for all
to service_role
using (true)
with check (true);

revoke all on table public.invite_grants from public, anon, authenticated;
grant select, insert, update, delete on table public.invite_grants to service_role;

alter table public.invite_grants
  add column if not exists eval_consent_version text,
  add column if not exists eval_consent_at timestamptz;

drop function if exists public.redeem_invite_code(text, text);

create or replace function public.redeem_invite_code(
  p_user_id text,
  p_code text,
  p_eval_consent_version text default null
)
returns table (
  ok boolean,
  error_code text,
  invite_expires_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_user_id text := trim(coalesce(p_user_id, ''));
  v_code text := upper(trim(coalesce(p_code, '')));
  v_eval_consent_version text := nullif(trim(coalesce(p_eval_consent_version, '')), '');
  v_existing_grant public.invite_grants%rowtype;
  v_existing_code_active boolean := false;
  v_existing_active boolean := false;
  v_code_row public.invite_codes%rowtype;
  v_grant_expires_at timestamptz;
begin
  if length(v_user_id) = 0 then
    raise exception 'p_user_id must not be empty';
  end if;

  if v_eval_consent_version is null or length(v_eval_consent_version) > 64 then
    return query select false, 'beta-consent-required'::text, null::timestamptz;
    return;
  end if;

  if length(v_code) < 3 or length(v_code) > 64 then
    return query select false, 'invite-invalid'::text, null::timestamptz;
    return;
  end if;

  -- Serialize concurrent redemptions per user before any row reads (prevents first-time insert races)
  perform pg_advisory_xact_lock(hashtextextended('redeem_invite_code:' || v_user_id, 0));

  select g.*
  into v_existing_grant
  from public.invite_grants g
  where g.user_id = v_user_id
  for update;

  if v_existing_grant.user_id is not null then
    if v_existing_grant.revoked_at is not null then
      return query select false, 'invite-invalid'::text, null::timestamptz;
      return;
    end if;

    select c.is_active
    into v_existing_code_active
    from public.invite_codes c
    where c.code = v_existing_grant.code;

    v_existing_active :=
      coalesce(v_existing_code_active, false)
      and (v_existing_grant.expires_at is null or v_existing_grant.expires_at > v_now);

    if v_existing_grant.code <> v_code and v_existing_active then
      return query select false, 'invite-already-redeemed'::text, v_existing_grant.expires_at;
      return;
    end if;
  end if;

  select c.*
  into v_code_row
  from public.invite_codes c
  where c.code = v_code
  for update;

  if not found then
    return query select false, 'invite-invalid'::text, null::timestamptz;
    return;
  end if;

  if v_existing_grant.user_id is not null and v_existing_grant.code = v_code then
    if v_existing_active and v_code_row.is_active then
      update public.invite_grants
      set eval_consent_version = coalesce(public.invite_grants.eval_consent_version, v_eval_consent_version),
          eval_consent_at = coalesce(public.invite_grants.eval_consent_at, v_now)
      where user_id = v_user_id
        and public.invite_grants.eval_consent_at is null;

      return query select true, null::text, v_existing_grant.expires_at;
      return;
    end if;

    if not v_code_row.is_active then
      return query select false, 'invite-invalid'::text, null::timestamptz;
      return;
    end if;

    return query select false, 'invite-already-redeemed'::text, null::timestamptz;
    return;
  end if;

  if not v_code_row.is_active then
    return query select false, 'invite-invalid'::text, null::timestamptz;
    return;
  end if;

  if v_code_row.expires_at is not null and v_code_row.expires_at <= v_now then
    return query select false, 'invite-expired'::text, null::timestamptz;
    return;
  end if;

  if v_code_row.used_count >= v_code_row.max_uses then
    return query select false, 'invite-exhausted'::text, null::timestamptz;
    return;
  end if;

  update public.invite_codes
  set used_count = used_count + 1
  where code = v_code
    and used_count < max_uses;

  if not found then
    return query select false, 'invite-exhausted'::text, null::timestamptz;
    return;
  end if;

  v_grant_expires_at := case
    when v_code_row.grant_duration_days is not null
      then v_now + make_interval(days => v_code_row.grant_duration_days)
    else null
  end;

  insert into public.invite_grants (
    user_id,
    code,
    granted_at,
    expires_at,
    revoked_at,
    eval_consent_version,
    eval_consent_at
  )
  values (
    v_user_id,
    v_code,
    v_now,
    v_grant_expires_at,
    null,
    v_eval_consent_version,
    v_now
  )
  on conflict (user_id) do update
  set code = excluded.code,
      granted_at = excluded.granted_at,
      expires_at = excluded.expires_at,
      revoked_at = null,
      eval_consent_version = excluded.eval_consent_version,
      eval_consent_at = excluded.eval_consent_at;

  return query select true, null::text, v_grant_expires_at;
end;
$$;

revoke all on function public.redeem_invite_code(text, text, text) from public, anon, authenticated;
grant execute on function public.redeem_invite_code(text, text, text) to service_role;

create table if not exists public.beta_coach_eval_logs (
  id bigint generated always as identity primary key,
  subject_digest text not null check (length(trim(subject_digest)) > 0),
  session_date date not null,
  turn_index integer not null default 0 check (turn_index >= 0),
  request_kind text not null check (
    request_kind in ('initial_plan', 'plan_regeneration', 'plan_update', 'session_briefing', 'chat')
  ),
  coaching_mode text not null check (coaching_mode in ('execution', 'planning')),
  workout_phase text not null check (workout_phase in ('planning', 'mid-workout', 'post-workout')),
  locale text not null,
  model text not null,
  prompt_version text not null,
  question text,
  input_snapshot jsonb not null,
  advice jsonb not null,
  guardrail_overrides jsonb not null default '[]'::jsonb,
  override_count integer not null default 0 check (override_count >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);

create index if not exists idx_beta_coach_eval_logs_subject_digest
  on public.beta_coach_eval_logs (subject_digest, created_at desc);

create index if not exists idx_beta_coach_eval_logs_expires_at
  on public.beta_coach_eval_logs (expires_at);

create index if not exists idx_beta_coach_eval_logs_created_at
  on public.beta_coach_eval_logs (created_at desc);

alter table public.beta_coach_eval_logs enable row level security;

drop policy if exists "service_role_full_access" on public.beta_coach_eval_logs;
create policy "service_role_full_access"
on public.beta_coach_eval_logs
for all
to service_role
using (true)
with check (true);

revoke all on table public.beta_coach_eval_logs from public, anon, authenticated;
grant select, insert, update, delete on table public.beta_coach_eval_logs to service_role;

create or replace view public.v_beta_coach_eval_daily
with (security_invoker = true) as
select
  (created_at at time zone 'utc')::date as eval_date,
  model,
  prompt_version,
  request_kind,
  count(*)::bigint as total_turns,
  count(distinct subject_digest)::bigint as unique_testers,
  count(*) filter (where turn_index > 0)::bigint as followup_turns,
  round(
    (count(*) filter (where turn_index > 0)::numeric / nullif(count(*), 0)),
    4
  ) as followup_rate,
  count(*) filter (where override_count > 0)::bigint as turns_with_overrides,
  coalesce(sum(override_count), 0)::bigint as total_overrides,
  round(
    (count(*) filter (where override_count > 0)::numeric / nullif(count(*), 0)),
    4
  ) as override_rate
from public.beta_coach_eval_logs
where expires_at > now()
group by (created_at at time zone 'utc')::date, model, prompt_version, request_kind;

revoke all on public.v_beta_coach_eval_daily from public, anon, authenticated;
grant select on public.v_beta_coach_eval_daily to service_role;

create or replace view public.v_beta_coach_eval_transcripts
with (security_invoker = true) as
select
  id,
  left(subject_digest, 15) as tester_alias,
  subject_digest,
  session_date,
  turn_index,
  created_at,
  request_kind,
  coaching_mode,
  workout_phase,
  locale,
  model,
  prompt_version,
  question,
  advice->>'coachMessage' as coach_message,
  advice->>'scratchpad' as coach_reasoning,
  advice->'recommendedWorkout' as recommended_workout,
  guardrail_overrides,
  override_count,
  input_snapshot,
  expires_at
from public.beta_coach_eval_logs
where expires_at > now()
order by session_date desc, subject_digest asc, turn_index asc, created_at asc;

revoke all on public.v_beta_coach_eval_transcripts from public, anon, authenticated;
grant select on public.v_beta_coach_eval_transcripts to service_role;

drop function if exists public.authorize_ai_request(text, text, text, text, integer, integer, integer, bigint);

create or replace function public.authorize_ai_request(
  p_user_id text,
  p_subject_digest text,
  p_previous_subject_digest text default null,
  p_kind text default 'coach',
  p_paid_daily_limit integer default 15,
  p_free_daily_limit integer default 5,
  p_global_cap integer default null,
  p_global_cost_cap_usd_micros bigint default null
)
returns table (
  allowed boolean,
  denial_reason text,
  admitted_source text,
  current_count integer,
  daily_limit integer,
  reset_at timestamptz,
  global_capped boolean,
  entitlement_source text,
  can_use_coach boolean,
  can_use_classify boolean,
  evaluated_at timestamptz,
  free_coach_used integer,
  free_coach_limit integer,
  free_classify_used integer,
  free_classify_limit integer,
  subscription_status text,
  cancel_at_period_end boolean,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  invite_expires_at timestamptz,
  has_customer_portal boolean,
  beta_eval_logging_enabled boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_today date := (v_now at time zone 'utc')::date;
  v_reset_at timestamptz := ((v_today + 1)::timestamp at time zone 'utc');
  v_global_daily_cap constant integer := 10000;
  v_default_global_cost_cap_micros constant bigint := 5000000;
  v_global_cap integer;
  v_global_cost_cap bigint;
  v_global_count integer;
  v_global_cost_micros bigint := 0;
  v_free_coach_limit constant integer := 30;
  v_free_classify_limit constant integer := 40;
  v_daily_count integer := 0;
  v_free_coach_used integer := 0;
  v_free_classify_used integer := 0;
  v_prev_coach_used integer := 0;
  v_prev_classify_used integer := 0;
  v_sub_status text;
  v_sub_cancel_at_period_end boolean;
  v_sub_current_period_end timestamptz;
  v_sub_grace_ends_at timestamptz;
  v_provider_customer_id text;
  v_has_customer_portal boolean := false;
  v_has_active_subscription boolean := false;
  v_has_active_invite boolean := false;
  v_invite_expires_at timestamptz;
  v_beta_eval_logging_enabled boolean := false;
  v_effective_daily_limit integer;
  v_can_use_coach boolean;
  v_can_use_classify boolean;
  v_entitlement_source text;
begin
  if p_user_id is null or length(trim(p_user_id)) = 0 then
    raise exception 'p_user_id must not be empty';
  end if;

  if p_subject_digest is null or length(trim(p_subject_digest)) = 0 then
    raise exception 'p_subject_digest must not be empty';
  end if;

  if p_kind is null or p_kind not in ('coach', 'classify') then
    raise exception 'Invalid quota kind: %', p_kind;
  end if;

  if p_paid_daily_limit is null or p_paid_daily_limit <= 0 then
    raise exception 'p_paid_daily_limit must be positive';
  end if;

  if p_free_daily_limit is null or p_free_daily_limit <= 0 then
    raise exception 'p_free_daily_limit must be positive';
  end if;

  select
    s.status,
    s.cancel_at_period_end,
    s.current_period_end,
    s.grace_ends_at,
    s.provider_customer_id
  into
    v_sub_status,
    v_sub_cancel_at_period_end,
    v_sub_current_period_end,
    v_sub_grace_ends_at,
    v_provider_customer_id
  from public.user_subscriptions s
  where s.user_id = p_user_id;

  v_has_customer_portal :=
    v_provider_customer_id is not null and length(trim(v_provider_customer_id)) > 0;

  v_has_active_subscription := coalesce(
    (
      v_sub_status in ('active', 'trialing')
      and (
        not coalesce(v_sub_cancel_at_period_end, false)
        or v_sub_current_period_end is null
        or v_sub_current_period_end > v_now
      )
    )
    or (
      v_sub_status = 'past_due'
      and v_sub_grace_ends_at is not null
      and v_sub_grace_ends_at > v_now
    ),
    false
  );

  if not v_has_active_subscription then
    select true, g.expires_at, (g.eval_consent_at is not null)
    into v_has_active_invite, v_invite_expires_at, v_beta_eval_logging_enabled
    from public.invite_grants g
    join public.invite_codes c on c.code = g.code
    where g.user_id = p_user_id
      and c.is_active = true
      and g.revoked_at is null
      and (g.expires_at is null or g.expires_at > v_now);

    v_has_active_invite := coalesce(v_has_active_invite, false);
    v_beta_eval_logging_enabled := coalesce(v_beta_eval_logging_enabled, false);
  end if;

  if not v_has_active_invite then
    v_invite_expires_at := null;
    v_beta_eval_logging_enabled := false;
  end if;

  v_effective_daily_limit :=
    case
      when v_has_active_subscription or v_has_active_invite then p_paid_daily_limit
      else p_free_daily_limit
    end;

  v_global_cap := coalesce(
    p_global_cap,
    case when p_kind = 'coach' then v_global_daily_cap else v_global_daily_cap * 2 end
  );
  v_global_cost_cap := coalesce(p_global_cost_cap_usd_micros, v_default_global_cost_cap_micros);

  -- Lock-free O(1) fast-path check against global daily request + spend caps (no writes or pruning on rejection)
  if v_global_cap > 0 and v_global_cost_cap > 0 then
    if p_kind = 'coach' then
      select g.coaching_count, g.estimated_cost_usd_micros
      into v_global_count, v_global_cost_micros
      from public.ai_daily_global_usage g
      where g.usage_date = v_today;
    else
      select g.classify_count, g.estimated_cost_usd_micros
      into v_global_count, v_global_cost_micros
      from public.ai_daily_global_usage g
      where g.usage_date = v_today;
    end if;
  end if;

  if v_global_cap <= 0
     or coalesce(v_global_count, 0) >= v_global_cap
     or v_global_cost_cap <= 0
     or coalesce(v_global_cost_micros, 0) >= v_global_cost_cap then
    select f.coach_used, f.classify_used
    into v_free_coach_used, v_free_classify_used
    from public.free_allowance_usage f
    where f.subject_digest = p_subject_digest;

    v_free_coach_used := coalesce(v_free_coach_used, 0);
    v_free_classify_used := coalesce(v_free_classify_used, 0);

    if p_previous_subject_digest is not null
       and length(trim(p_previous_subject_digest)) > 0
       and p_previous_subject_digest <> p_subject_digest then
      select f.coach_used, f.classify_used
      into v_prev_coach_used, v_prev_classify_used
      from public.free_allowance_usage f
      where f.subject_digest = p_previous_subject_digest;

      v_free_coach_used := greatest(v_free_coach_used, coalesce(v_prev_coach_used, 0));
      v_free_classify_used := greatest(v_free_classify_used, coalesce(v_prev_classify_used, 0));
    end if;

    if v_has_active_subscription then
      v_can_use_coach := true;
      v_can_use_classify := true;
      v_entitlement_source := 'subscription';
    elsif v_has_active_invite then
      v_can_use_coach := true;
      v_can_use_classify := true;
      v_entitlement_source := 'invite_grant';
    else
      v_can_use_coach := v_free_coach_used < v_free_coach_limit;
      v_can_use_classify := v_free_classify_used < v_free_classify_limit;
      v_entitlement_source := case when v_can_use_coach or v_can_use_classify then 'free_allowance' else 'none' end;
    end if;

    return query select
      false,
      'rate-limit-exceeded'::text,
      'none'::text,
      v_effective_daily_limit,
      v_effective_daily_limit,
      v_reset_at,
      true,
      v_entitlement_source,
      v_can_use_coach,
      v_can_use_classify,
      v_now,
      v_free_coach_used,
      v_free_coach_limit,
      v_free_classify_used,
      v_free_classify_limit,
      v_sub_status,
      v_sub_cancel_at_period_end,
      v_sub_current_period_end,
      v_sub_grace_ends_at,
      v_invite_expires_at,
      v_has_customer_portal,
      v_beta_eval_logging_enabled;
    return;
  end if;

  -- Probabilistically prune expired request recovery rows (30-minute hard TTL) and expired beta eval logs (30-day TTL) on coach requests
  if p_kind = 'coach' and random() < 0.05 then
    delete from public.ai_request_results
    where expires_at <= v_now;

    delete from public.beta_coach_eval_logs
    where expires_at <= v_now;
  end if;

  -- Probabilistically prune daily rows (30d) and FreeAllowance inactivity rows (24 months, separate TTL)
  if random() < 0.01 then
    delete from public.ai_daily_usage
    where usage_date < (v_today - 30);

    delete from public.ai_daily_global_usage
    where usage_date < (v_today - 30);

    delete from public.free_allowance_usage
    where updated_at < (v_now - interval '24 months');
  end if;

  -- Deadlock-free lock ordering matching refund_ai_quota:
  -- 1. ai_daily_usage(user_id, usage_date) -> 2. free_allowance_usage(subject_digest) -> 3. ai_daily_global_usage(usage_date)
  insert into public.ai_daily_usage (user_id, usage_date)
  values (p_user_id, v_today)
  on conflict (user_id, usage_date) do nothing;

  if p_kind = 'coach' then
    select u.coaching_count into v_daily_count
    from public.ai_daily_usage u
    where u.user_id = p_user_id and u.usage_date = v_today
    for update;
  else
    select u.classify_count into v_daily_count
    from public.ai_daily_usage u
    where u.user_id = p_user_id and u.usage_date = v_today
    for update;
  end if;

  if p_previous_subject_digest is not null
     and length(trim(p_previous_subject_digest)) > 0
     and p_previous_subject_digest <> p_subject_digest then
    select f.coach_used, f.classify_used
    into v_prev_coach_used, v_prev_classify_used
    from public.free_allowance_usage f
    where f.subject_digest = p_previous_subject_digest;
  end if;

  if v_has_active_subscription or v_has_active_invite then
    select f.coach_used, f.classify_used
    into v_free_coach_used, v_free_classify_used
    from public.free_allowance_usage f
    where f.subject_digest = p_subject_digest;

    v_free_coach_used := greatest(coalesce(v_free_coach_used, 0), coalesce(v_prev_coach_used, 0));
    v_free_classify_used := greatest(coalesce(v_free_classify_used, 0), coalesce(v_prev_classify_used, 0));
    v_can_use_coach := true;
    v_can_use_classify := true;
    v_entitlement_source := case when v_has_active_subscription then 'subscription' else 'invite_grant' end;
  else
    insert into public.free_allowance_usage (subject_digest, coach_used, classify_used, updated_at)
    values (
      p_subject_digest,
      coalesce(v_prev_coach_used, 0),
      coalesce(v_prev_classify_used, 0),
      v_now
    )
    on conflict (subject_digest) do update
    set coach_used = greatest(public.free_allowance_usage.coach_used, excluded.coach_used),
        classify_used = greatest(public.free_allowance_usage.classify_used, excluded.classify_used),
        updated_at = v_now
    where public.free_allowance_usage.coach_used < excluded.coach_used
       or public.free_allowance_usage.classify_used < excluded.classify_used;

    select f.coach_used, f.classify_used
    into v_free_coach_used, v_free_classify_used
    from public.free_allowance_usage f
    where f.subject_digest = p_subject_digest
    for update;

    v_can_use_coach := v_free_coach_used < v_free_coach_limit;
    v_can_use_classify := v_free_classify_used < v_free_classify_limit;
    v_entitlement_source := case when v_can_use_coach or v_can_use_classify then 'free_allowance' else 'none' end;

    -- Evaluate coach vs classify pools independently so exhausting 40 classify calls never blocks coach requests
    if (p_kind = 'coach' and v_free_coach_used >= v_free_coach_limit)
       or (p_kind = 'classify' and v_free_classify_used >= v_free_classify_limit) then
      return query select
        false,
        'payment-required'::text,
        'none'::text,
        v_daily_count,
        v_effective_daily_limit,
        v_reset_at,
        false,
        v_entitlement_source,
        v_can_use_coach,
        v_can_use_classify,
        v_now,
        v_free_coach_used,
        v_free_coach_limit,
        v_free_classify_used,
        v_free_classify_limit,
        v_sub_status,
        v_sub_cancel_at_period_end,
        v_sub_current_period_end,
        v_sub_grace_ends_at,
        null::timestamptz,
        v_has_customer_portal,
        false;
      return;
    end if;
  end if;

  -- Enforce per-user daily limit before locking or modifying the global counter
  if v_daily_count >= v_effective_daily_limit then
    return query select
      false,
      'rate-limit-exceeded'::text,
      'none'::text,
      v_daily_count,
      v_effective_daily_limit,
      v_reset_at,
      false,
      v_entitlement_source,
      v_can_use_coach,
      v_can_use_classify,
      v_now,
      v_free_coach_used,
      v_free_coach_limit,
      v_free_classify_used,
      v_free_classify_limit,
      v_sub_status,
      v_sub_cancel_at_period_end,
      v_sub_current_period_end,
      v_sub_grace_ends_at,
      v_invite_expires_at,
      v_has_customer_portal,
      v_beta_eval_logging_enabled;
    return;
  end if;

  insert into public.ai_daily_global_usage (usage_date, coaching_count, classify_count, updated_at)
  values (
    v_today,
    case when p_kind = 'coach' then 1 else 0 end,
    case when p_kind = 'classify' then 1 else 0 end,
    v_now
  )
  on conflict (usage_date) do update
  set coaching_count = public.ai_daily_global_usage.coaching_count + case when p_kind = 'coach' then 1 else 0 end,
      classify_count = public.ai_daily_global_usage.classify_count + case when p_kind = 'classify' then 1 else 0 end,
      updated_at = v_now
  where (
    case
      when p_kind = 'coach' then public.ai_daily_global_usage.coaching_count
      else public.ai_daily_global_usage.classify_count
    end
  ) < v_global_cap
    and public.ai_daily_global_usage.estimated_cost_usd_micros < v_global_cost_cap;

  if not found then
    return query select
      false,
      'rate-limit-exceeded'::text,
      'none'::text,
      v_effective_daily_limit,
      v_effective_daily_limit,
      v_reset_at,
      true,
      v_entitlement_source,
      v_can_use_coach,
      v_can_use_classify,
      v_now,
      v_free_coach_used,
      v_free_coach_limit,
      v_free_classify_used,
      v_free_classify_limit,
      v_sub_status,
      v_sub_cancel_at_period_end,
      v_sub_current_period_end,
      v_sub_grace_ends_at,
      v_invite_expires_at,
      v_has_customer_portal,
      v_beta_eval_logging_enabled;
    return;
  end if;

  if p_kind = 'coach' then
    update public.ai_daily_usage
    set coaching_count = public.ai_daily_usage.coaching_count + 1,
        updated_at = v_now
    where public.ai_daily_usage.user_id = p_user_id
      and public.ai_daily_usage.usage_date = v_today
    returning public.ai_daily_usage.coaching_count into v_daily_count;

    if not v_has_active_subscription and not v_has_active_invite then
      update public.free_allowance_usage
      set coach_used = public.free_allowance_usage.coach_used + 1,
          updated_at = v_now
      where public.free_allowance_usage.subject_digest = p_subject_digest
      returning public.free_allowance_usage.coach_used into v_free_coach_used;
    end if;
  else
    update public.ai_daily_usage
    set classify_count = public.ai_daily_usage.classify_count + 1,
        updated_at = v_now
    where public.ai_daily_usage.user_id = p_user_id
      and public.ai_daily_usage.usage_date = v_today
    returning public.ai_daily_usage.classify_count into v_daily_count;

    if not v_has_active_subscription and not v_has_active_invite then
      update public.free_allowance_usage
      set classify_used = public.free_allowance_usage.classify_used + 1,
          updated_at = v_now
      where public.free_allowance_usage.subject_digest = p_subject_digest
      returning public.free_allowance_usage.classify_used into v_free_classify_used;
    end if;
  end if;

  if not v_has_active_subscription and not v_has_active_invite then
    v_can_use_coach := v_free_coach_used < v_free_coach_limit;
    v_can_use_classify := v_free_classify_used < v_free_classify_limit;
    v_entitlement_source := case when v_can_use_coach or v_can_use_classify then 'free_allowance' else 'none' end;
  end if;

  return query select
    true,
    null::text,
    case
      when v_has_active_subscription then 'subscription'::text
      when v_has_active_invite then 'invite_grant'::text
      else 'free_allowance'::text
    end,
    v_daily_count,
    v_effective_daily_limit,
    v_reset_at,
    false,
    v_entitlement_source,
    v_can_use_coach,
    v_can_use_classify,
    v_now,
    v_free_coach_used,
    v_free_coach_limit,
    v_free_classify_used,
    v_free_classify_limit,
    v_sub_status,
    v_sub_cancel_at_period_end,
    v_sub_current_period_end,
    v_sub_grace_ends_at,
    v_invite_expires_at,
    v_has_customer_portal,
    v_beta_eval_logging_enabled;
end;
$$;

revoke all on function public.authorize_ai_request(text, text, text, text, integer, integer, integer, bigint) from public, anon, authenticated;
grant execute on function public.authorize_ai_request(text, text, text, text, integer, integer, integer, bigint) to service_role;

drop function if exists public.delete_user_account_data(text, text, text, text);

create or replace function public.delete_user_account_data(
  p_user_id text,
  p_canceled_subscription_id text default null,
  p_pending_cancel_subscription_id text default null,
  p_pending_cancel_error text default null,
  p_subject_digest text default null,
  p_previous_subject_digest text default null
)
returns table (
  billing_cancellation_pending boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_existing_sub_id text;
  v_existing_status text;
  v_canceled_sub_id text := nullif(trim(coalesce(p_canceled_subscription_id, '')), '');
  v_pending_sub_id text := nullif(trim(coalesce(p_pending_cancel_subscription_id, '')), '');
  v_subject_digest text := nullif(trim(coalesce(p_subject_digest, '')), '');
  v_previous_subject_digest text := nullif(trim(coalesce(p_previous_subject_digest, '')), '');
  v_has_pending boolean := false;
begin
  if p_user_id is null or length(trim(p_user_id)) = 0 then
    raise exception 'p_user_id must not be empty';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('sync_subscription:' || p_user_id, 0));

  select us.provider_subscription_id, us.status
  into v_existing_sub_id, v_existing_status
  from public.user_subscriptions us
  where us.user_id = p_user_id
  limit 1;

  delete from public.user_subscriptions
  where user_id = p_user_id;

  delete from public.invite_grants
  where user_id = p_user_id;

  delete from public.ai_daily_usage
  where user_id = p_user_id;

  delete from public.ai_request_results
  where user_id = p_user_id;

  if v_subject_digest is not null then
    delete from public.beta_coach_eval_logs
    where subject_digest = v_subject_digest;
  end if;

  if v_previous_subject_digest is not null and v_previous_subject_digest is distinct from v_subject_digest then
    delete from public.beta_coach_eval_logs
    where subject_digest = v_previous_subject_digest;
  end if;

  -- Truly anonymize monthly token cost rows per (user_id, year_month) with an unlinked random UUID
  -- while retaining free_allowance_usage (keyed by HMAC subject_digest, 24-month inactivity TTL).
  with distinct_months as materialized (
    select
      m.year_month,
      'deleted:' || pg_catalog.gen_random_uuid()::text as anonymized_key
    from (
      select distinct year_month
      from public.ai_monthly_token_usage
      where actor_key = p_user_id
    ) m
  )
  update public.ai_monthly_token_usage t
  set actor_key = dm.anonymized_key,
      is_anonymized = true,
      updated_at = v_now
  from distinct_months dm
  where t.actor_key = p_user_id
    and t.year_month = dm.year_month;

  if v_pending_sub_id is not null then
    insert into public.pending_subscription_cancellations (
      provider_subscription_id,
      created_at,
      last_error
    )
    values (
      v_pending_sub_id,
      v_now,
      case
        when p_pending_cancel_error is not null and length(trim(p_pending_cancel_error)) > 0
          then left(trim(p_pending_cancel_error), 200)
        else null
      end
    )
    on conflict (provider_subscription_id) do update
    set last_error = excluded.last_error,
        created_at = excluded.created_at;

    v_has_pending := true;
  end if;

  -- Close concurrent checkout race: if a different non-terminated subscription landed before the lock, queue it for cancellation.
  if v_existing_sub_id is not null
     and v_existing_status in ('active', 'trialing', 'past_due', 'unpaid', 'paused')
     and (v_canceled_sub_id is null or v_existing_sub_id <> v_canceled_sub_id)
     and (v_pending_sub_id is null or v_existing_sub_id <> v_pending_sub_id) then
    insert into public.pending_subscription_cancellations (
      provider_subscription_id,
      created_at,
      last_error
    )
    values (
      v_existing_sub_id,
      v_now,
      'concurrent-subscription-detected'
    )
    on conflict (provider_subscription_id) do update
    set last_error = excluded.last_error,
        created_at = excluded.created_at;

    v_has_pending := true;
  end if;

  return query select v_has_pending;
end;
$$;

revoke all on function public.delete_user_account_data(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.delete_user_account_data(text, text, text, text, text, text) to service_role;

commit;
