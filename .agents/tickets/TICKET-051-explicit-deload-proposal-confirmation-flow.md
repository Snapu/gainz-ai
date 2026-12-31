# 51: Explicit DeloadProposal Confirmation Flow in Coach Chat

**Parent:** [Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-046-wayfinder-structured-exercise-schemas-and-coaching-contracts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** _(none)_

## Question

How should Gainz AI eliminate silent `startDeload: true` auto-activation and the 4 EN/DE user-intent regexes in `isNegatedOrSkepticalDeloadQuestion` (`supabase/functions/ai-coach/postProcess.ts` & `index.ts`), bringing Coach chat into full compliance with `GLOSSARY.md` (_"DeloadPhase: Always user-authorized; never silently auto-activated"_) and Coding Standard #6?

Specifically, resolve:

1. **`DeloadProposal` domain & Edge contract:** Replace `startDeload?: boolean` in `CoachingAdvice` / `schemas.ts` with a structured `deloadProposal` (analogous to `PlanProposal`). What fields belong on `DeloadProposal` (e.g., lifecycle state `pending | accepted | dismissed | superseded`, rationale/trigger context, suggested duration or protocol summary), and when is the Edge Function permitted to emit it (e.g., suppressed when `deload.status === "active"` or during `PostDeloadReentry`, never gated by user-text regexes)?
2. **Interaction with `suggestedFollowUps` & direct requests:** When an athlete taps a follow-up chip or types _"Starte jetzt den Deload"_, should the Coach still respond with a 1-tap `DeloadProposalCard` (consistent with `PlanProposal` — 0 silent state mutations from LLM output), or should follow-up chips trigger a client-side action directly?
3. **Chat UX & state transitions:** How should `DeloadProposalCard` render inside `CoachTab` (reusing design tokens and `PlanProposalCard` patterns), what happens on 1-tap confirm (`deloadStore.startDeload(...)` + immediate `DeloadOverlay` projection + marking proposal `accepted`), and how does it behave if the user starts a deload from `HomeTab`/`InsightsTab` in the meantime?
4. **Prompt & `postProcess.ts` cleanup:** Confirm removal of `isNegatedOrSkepticalDeloadQuestion`, `startDeload` clamping overrides, and `allowStartDeload` gating in `index.ts` / `schemas.ts`.

## Resolution

**Decision (user-authorized `DeloadProposal` flow — zero deload intent regexes):**

1. **Minimal `deloadProposal` contract & emission gate (`schemas.ts` / `index.ts`):**
   - Replace `startDeload?: boolean` on `CoachingAdvice` with a flat optional object `deloadProposal?: { reason: string }` (depth 1, Gemini FSM-safe; `reason` is a single concise localized sentence explaining why a deload is recommended).
   - Deterministic protocol parameters (`7 days`, `-45% sets`, `-10% load`, `RPE 6.5`) and fatigue context (`riskScore`, `triggeredBy`) come strictly from client state (`trainingInsightsStore`), never from LLM text.
   - Allow `deloadProposal` in `schemas.ts` whenever `mode === "execution" && deloadStatus !== "active"` (no regex gating on `dto.question`, and permitted on automated fatigue/check-in turns because it never mutates state silently). Prompt advises against proposing during `PostDeloadReentry` without hard-blocking acute injury/illness cases.
   - Client lifecycle (`DeloadProposalStatus`, mirroring `PlanProposalStatus`): `"pending" | "accepted" | "superseded"`, backed by `deloadProposalAcceptedAt?: string` on `CoachingMessage`. Only the latest proposal is `pending` while `!deloadStore.active`; starting a deload from `HomeTab`/`InsightsTab` or receiving a newer proposal transitions older cards deterministically to `superseded`.
2. **Zero silent mutations & 0 ms `DeloadOverlay` handoff:**
   - Chat replies NEVER auto-activate a `DeloadPhase` — even when the athlete taps a deload follow-up chip or types a direct request, the Coach emits `deloadProposal` and the athlete confirms with 1 tap.
   - Automated daily coaching turns under fatigue may emit both a regular `recommendedWorkout` and `deloadProposal` (regular workout stays active until the athlete taps **Start Deload**); direct deload chat requests omit `recommendedWorkout`.
   - Accepting `deloadProposal` calls `deloadStore.startDeload(riskScore, triggeredBy.length > 0 ? triggeredBy : ["manual"])` via an explicit `acceptDeloadProposal(messageId)` store action, immediately projecting today's workout and `PlanTab` through `DeloadOverlay` in 0 ms with zero follow-up AI call.
3. **Compact `DeloadProposalCard` UX (`CoachTab.vue`):**
   - Uses `UiCard` + existing `PlanProposalCard` design tokens: header with icon, title (_"7-Day Deload Week"_), `uppercase tracking-wider` status `UiBadge` (`PROPOSED` / `STARTED` / `SUPERSEDED`), 1-line `proposal.reason`, compact deterministic protocol summary (`-45% sets · -10% load · RPE 6.5 · 7 days`), primary 1-tap CTA **Start Deload** when `pending` (no explicit Dismiss button), and **Open in Train Tab** (`ArrowRight`) when `accepted`.
4. **Complete cleanup of intent regexes & `startingDeload` branches:**
   - Delete `isNegatedOrSkepticalDeloadQuestion`, `SKEPTICAL_QUESTION_RE`, `NEGATION_REJECT_RE`, `DELOAD_TERM_RE`, `STANDALONE_NEGATION_RE`, and the `negated_or_skeptical_deload` override code from `postProcess.ts` / `index.ts` / `betaEvalLog.ts`.
   - Simplify `isDeloadTurn` in `postProcess.ts` to `deloadStatus === "active"` (deleting all `startingDeload` branches).
   - Delete the silent `if (result.advice.startDeload === true)` auto-activation block in `aiOrchestratorStore.ts`.

**Glossary updated:** Added `DeloadProposal` to `GLOSSARY.md`.
