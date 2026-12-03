-- Declarative schema: Mandatory Pseudonymized Beta Coach Evaluation Logging (ADR-0003 / TICKET-025)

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
