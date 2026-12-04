# ADR-0003: Mandatory Pseudonymized Beta Coach Evaluation Logging (`InviteGrant`)

- **Status**: Accepted (Implemented in TICKET-025)
- **Date**: 2026-12-03
- **Deciders**: Product Owner, Principal AI Architect
- **Consulted**: Sports Science & Athlete Experience Team, Security & Privacy Review

---

## 1. Context & Problem Statement

ADR-0001 (§4.4) enforces strict GDPR Art. 9 Zero-PII Logging across Edge Functions: training telemetry, prompts, and AI outputs are never persisted server-side beyond the 30-minute idempotency/recovery window in `public.ai_request_results`. While this protects privacy in general production traffic, it leaves the team blind when diagnosing real-world coaching quality regressions (e.g., hallucinated log summaries, unsafe progressive overload jumps, or post-processing guardrail overrides) during closed beta testing.

We need a legally compliant, low-friction way to capture complete coaching turns from invited beta testers (`InviteGrant`) for post-hoc evaluation via Supabase SQL/MCP without compromising privacy for general/paid users or storing raw athlete PII.

---

## 2. Considered Options

- **No Server-Side Evaluation Logging**: Rely purely on ad-hoc user screenshots. Rejected because subtle prompt/adherence failures cannot be measured systematically across turns.
- **In-App Thumbs-Up/Down Feedback UI**: Rejected (YAGNI) — introduces UI clutter and selection bias, and cannot detect silent sports-science errors when a user trusts a bad recommendation. Evaluation will be performed directly against persisted turn logs via AI-assisted Supabase SQL analysis.
- **Global Opt-In Toggle Across All Users (Including Paid Subscribers)**: Rejected — unnecessary GDPR Art. 9 data footprint for paying athletes and potential GDPR Art. 7(4) consent-coupling issues.
- **Mandatory Informed Consent for `InviteGrant` Beta Testers (Selected)**: Require explicit, informed acceptance of a beta evaluation disclaimer during `InviteGrant` code redemption (`eval_consent_version`, `eval_consent_at` enforced server-side in `redeem_invite_code`), strictly scoped to active `InviteGrant` sessions.

---

## 3. Decision

We establish a targeted, consent-gated exception to ADR-0001 §4.4 exclusively for active `InviteGrant` beta testers:

1. **Mandatory Beta Disclaimer & Consent Gate**: `InviteCodeForm.vue` requires checking a dedicated beta evaluation logging disclaimer before redeeming an invite code, and `redeem_invite_code` enforces `eval_consent_version` + `eval_consent_at` persistence on `public.invite_grants`.
2. **Pseudonymized Append-Only Storage (`public.beta_coach_eval_logs`)**:
   - Locked down via RLS (`service_role` only; revoked from `public`, `anon`, and `authenticated`).
   - Keyed by HMAC `subject_digest` (`_shared/subjectDigest.ts`), never raw `user_id`, email, or OAuth tokens.
   - Written asynchronously inside `ai-coach/index.ts` via `EdgeRuntime.waitUntil(...)` strictly when `entitlement_source === "invite_grant"` and `eval_consent_at IS NOT NULL`.
   - Stores `request_kind`, `model`, `prompt_version`, compact structured input snapshot (progression prescriptions, adherence verdicts, workload metrics, sanitized `question` — explicitly omitting `freeUserInput`), structured `advice` response, and `guardrail_overrides` (recording whenever `postProcess.ts` clamps or corrects an LLM output).
3. **Retention & Erasure Hygiene**:
   - Hard **30-day TTL** (`expires_at`), probabilistically pruned during `authorize_ai_request`.
   - Extended `public.delete_user_account_data` cascade-deletes all `beta_coach_eval_logs` matching `p_subject_digest` on account deletion.
4. **SQL Analysis Views**: Pre-built SQL views enable direct AI/MCP inspection of daily volume, guardrail override rates, follow-up correction frequency, and grouped session transcripts without exposing raw user identities.

---

## 4. Consequences

- **Bulletproof Quality Feedback Loop**: Every beta coaching turn and guardrail override can be audited end-to-end with zero manual screenshot chasing.
- **Clear Legal & Architectural Boundary**: Paying subscribers (`Subscription`) and starter users (`FreeAllowance`) remain 100% under ADR-0001 §4.4 Zero-PII Logging.
- **Privacy Disclosure Requirement**: The public privacy policy must disclose consent-gated beta coaching evaluation logging (30-day retention, pseudonymized digest, deletion on account removal) before external beta rollout.
