# 50: Structured Target Metric Model Replacing targetReps Duration Heuristics

**Parent:** [Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-046-wayfinder-structured-exercise-schemas-and-coaching-contracts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** [Gemini Structured Output Schema Constraints for Exercise Prescriptions](./TICKET-047-gemini-structured-output-schema-constraints.md)

## Question

How should Gainz AI replace free-text `targetReps?: string` duration/distance parsing (`isDuration`, `upcastLegacyExercise` in `src/modules/aiCoach/domain/upcaster.ts` and `supabase/functions/ai-coach/postProcess.ts`, plus `parseDurationFromRepsString` in `_shared/planMath.ts`) with a strictly typed target metric contract?

Specifically, resolve:

1. **Canonical target metric representation:** Should every exercise declare structured numeric bounds (`targetRepsMin`, `targetRepsMax`, `targetDurationSeconds`, `targetDistanceMeters` — optionally with an explicit `targetMetric` discriminator `"reps" | "duration" | "distance"`), or retain a constrained rep-range string?
2. **Domain invariants & audit enforcement:** What invariant should `PlanAudit` / Zod ACL enforce when an exercise has missing or conflicting metric fields (e.g., both reps and duration, or `targetRepsMin > targetRepsMax`), and how should `planMath` (session duration estimation, `isPureTimedOrDistanceExercise`, `isStaticStretchExercise`), `postProcess` (rest clamping), and `SessionCompletion` consume the numeric fields directly?
3. **UI formatting & prefill:** How should `WorkoutExerciseCard`, `PlanTab`, `LogExerciseSheet` (replacing `parseFirstRep` / `splitReps`), and plan sharing format rep ranges (`8–12`), single reps (`10`), durations (`45 s`, `1 Min.`), and distances (`400 m`) purely from numbers + i18n?
4. **Full deletion of `upcaster.ts`:** Confirm whether `upcastLegacyExercise` and `isDuration` can be deleted completely once v3 plans and structured `recommendedWorkout` payloads are enforced.

## Resolution

**Decision (explicit `targetMetric` + integer fields — full deletion of `upcaster.ts` and all rep/duration string parsers):**

1. **Canonical target metric model on `PlannedExercise` and `recommendedWorkout`:**
   - Replace `targetReps?: string` completely with flat, Gemini-enforced fields (per [Gemini Structured Output Schema Constraints for Exercise Prescriptions](./TICKET-047-gemini-structured-output-schema-constraints.md)):
     - `targetMetric` (required enum): `"reps" | "duration" | "distance"`.
     - `targetRepsMin?: number` (integer `1–100`, when `targetMetric === "reps"`).
     - `targetRepsMax?: number` (integer `1–100`, when `targetMetric === "reps"`; defaults to `targetRepsMin` when omitted; swapped into ascending order if `min > max`).
     - `targetDurationSeconds?: number` (integer `1–14400`, when `targetMetric === "duration"`).
     - `targetDistanceMeters?: number` (integer `1–100000`, when `targetMetric === "distance"`).
2. **Exclusive-field normalization, `PlanAudit` invariant, and pure numeric consumers:**
   - In Zod / `postProcess`, strip metric fields that do not belong to `targetMetric`.
   - If the field matching `targetMetric` is missing, recover deterministically only when **exactly one** other valid metric field is present (re-aligning `targetMetric` to it); if no valid metric value is present at all, fail validation (`hard` `PlanAudit` violation → repair turn).
   - Consume numeric fields directly across `_shared/planMath.ts` (`estimateSingleSetExecSeconds`, `isPureTimedOrDistanceExercise`, `isStaticStretchExercise`), `postProcess.ts` (`clampRestSeconds` reading `targetRepsMax ?? targetRepsMin`), `_shared/deloadMath.ts` (`isPureCardioOrTimedExercise`), `trainingInsights/domain/progression.ts` (`PriorPrescriptionTarget` storing `targetRepsMin` / `targetRepsMax`), `prompt.ts`, and `SessionCompletion`.
3. **Single deep presentation seam (`formatExerciseTarget`) & direct numeric prefill:**
   - Route `WorkoutExerciseCard`, `PlanTab`, `PlanProposalSheet`, `WorkoutExerciseList`, and plan sharing through one central helper in `aiCoachPageHelpers.ts`:
     - `reps`: `"10"` when `min === max`, `"8–12"` (en-dash) otherwise; `LogExerciseSheet` prefills `targetRepsMax ?? targetRepsMin`.
     - `duration`: existing `formatDurationSeconds(targetDurationSeconds)`; `LogExerciseSheet` prefills directly from `targetDurationSeconds`.
     - `distance`: `${targetDistanceMeters} ${t("common.m")}`; `LogExerciseSheet` prefills directly from `targetDistanceMeters`.
4. **Full deletion of legacy string parsers & upcasters:**
   - Delete `src/modules/aiCoach/domain/upcaster.ts` completely (`isDuration`, `parseFirstRep`, `splitReps`, `upcastLegacyExercise`).
   - Delete the duplicated `isDuration`, `parseFirstRep`, `splitReps`, and `upcastLegacyExercise` in `supabase/functions/ai-coach/postProcess.ts`.
   - Delete `parseDurationFromRepsString` and `parseMaxRepFromTarget` in `supabase/functions/_shared/planMath.ts`.
   - Delete `parseRepRange` in `src/modules/trainingInsights/domain/progression.ts`.

**Glossary updated:** Added `TargetMetric` to `GLOSSARY.md`.
