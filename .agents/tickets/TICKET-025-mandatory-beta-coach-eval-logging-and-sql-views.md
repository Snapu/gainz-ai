# 25: Mandatory Beta Coach Evaluation Logging (`InviteGrant`) & SQL Views

**Parent:** Coach Progressive Overload Overhaul (Track 2)  
**Labels:** `ready-for-agent`, `tracer-bullet`, `infrastructure`, `edge`, `presentation`, `database`  
**Blocked by:** TICKET-024  
**Status:** done

**What to build:** Implement mandatory, consent-gated pseudonymized evaluation logging for invited beta testers (`InviteGrant`) per `ADR-0003`, with SQL views ready for AI-assisted Supabase MCP analysis.

## Acceptance Criteria

- [x] Supabase migration adds `eval_consent_version` and `eval_consent_at` to `public.invite_grants`, updates `redeem_invite_code` to require consent metadata, creates RLS-locked (`service_role` only) `public.beta_coach_eval_logs` (keyed by HMAC `subject_digest`, 30-day `expires_at`, storing `request_kind`, `model`, `prompt_version`, sanitized input snapshot omitting `freeUserInput`, structured `advice`, and `guardrail_overrides`), adds probabilistic pruning to `authorize_ai_request`, and extends `delete_user_account_data` to cascade-delete `beta_coach_eval_logs` by `p_subject_digest`.
- [x] Supabase SQL views expose daily metrics (request counts, override rates, follow-up rates by model/kind) and pseudonymized turn-level transcripts for MCP analysis.
- [x] `InviteCodeForm.vue` and `billing` Edge Function enforce an explicit mandatory beta evaluation logging disclaimer checkbox before redeeming an invite code.
- [x] `ai-coach/index.ts` asynchronously persists `beta_coach_eval_logs` via `waitUntil` strictly when `entitlement_source === "invite_grant"` and consent is recorded.
- [x] Deno edge tests, unit tests, and privacy/GDPR tests cover consent gating, omission of `freeUserInput`, `guardrail_overrides` capture, 30-day TTL pruning, and account deletion cascade.
