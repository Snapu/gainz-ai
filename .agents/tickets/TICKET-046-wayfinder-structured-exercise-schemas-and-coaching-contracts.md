# 46: Structured Exercise Schemas & Language-Independent Coaching Contracts

**Labels:** `wayfinder:map`  
**Status:** closed  
**Assignee:** _(unassigned)_

## Destination

A complete, decision-complete architecture and schema specification across all 4 DDD layers (`domain`, `application`, `infrastructure`, `presentation`) and the Supabase `ai-coach` Edge Function that eliminates all remaining language-dependent semantic regexes and string-matching heuristics across:

1. Exercise equipment, bilateral-dumbbell, and movement-class metadata (`deloadMath`, `exerciseMuscleMap`, `WorkoutExerciseCard`, `LogExerciseSheet`, `classifyExercises`).
2. Structured load prescriptions replacing `targetWeight: string` EN/DE bodyweight and pair-weight parsing across 6 files.
3. Explicit user-authorized `DeloadProposal` confirmation flow replacing silent `startDeload: true` auto-activation and `isNegatedOrSkepticalDeloadQuestion`.
4. Structured target metric prescriptions (reps / duration / distance) replacing free-text `targetReps` duration heuristics and `upcastLegacyExercise`.
5. Unconditional `weekNumber` badge display (deleting `shouldShowWeekBadge` and forbidding week prefixes in `sessionLabel`).

## Notes

- **Bounded Contexts:** Primary ownership in `aiCoach` (`TrainingPlan`, `PlannedExercise`, `CoachingAdvice`, `priorPrescriptions`, `upcaster`, `requestCoachingAdvice`, `classifyExercises`, `aiOrchestratorStore`, `WorkoutExerciseCard`, `aiCoachPageHelpers`) and `supabase/functions/` (`_shared/deloadMath.ts`, `_shared/planMath.ts`, `ai-coach/schemas.ts`, `ai-coach/prompt.ts`, `ai-coach/postProcess.ts`, `ai-coach/classify.ts`), coordinating with `trainingInsights` (`exerciseMuscleMap`, `deloadOverlay`, `resolveProgressionStepKg`), `trainingLogs` (`LogExerciseSheet`), `deload` (`DeloadPhase`), and `sharedKernel`.
- **Skills to consult in every session:** `grilling`, `domain-modeling`, `codebase-design` (plus `research` for research tickets and `prototype` if `DeloadProposal` card UX needs visual validation).
- **Standing Preferences (locked during charting):**
  - **Planning only** during wayfinding: resolve decisions and sharpen `GLOSSARY.md` first; no production code edits until the map is resolved and handed off to `/to-spec` → `/to-tickets`.
  - **Strict Coding Standard #6 (`.agents/AGENTS.md`):** Zero natural-language regexes or keyword lists on semantic display strings or free text in any language. Regexes are permitted strictly for language-independent syntax/format checks.
  - **Clean schema cutover preference:** Favor clean schema version cutovers (forcing fresh plan generation / clean breaks) over maintaining brittle legacy fallback parsers.
  - **Settled guardrail — `sessionLabel` vs. `weekNumber` badge (`shouldShowWeekBadge`):** No separate decision ticket needed. Strengthen schema description and prompt instructions so `sessionLabel` never embeds week prefixes, always render the structured `weekNumber` badge in `PlanTab.vue` and plan sharing, and delete `shouldShowWeekBadge` completely.

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [Gemini Structured Output Schema Constraints for Exercise Prescriptions](./TICKET-047-gemini-structured-output-schema-constraints.md): Use flat `enum` discriminators + typed integer/number fields (no `anyOf`/`const`/`pattern`/`minItems`/`maxItems`), align `properties` key order with `propertyOrdering`, keep depth at 4 with bounds in Zod, and raise `maxOutputTokens` or chunk `classify` batches for the 3 added fields.
- [Exercise Metadata & Equipment Classification Model](./TICKET-048-exercise-metadata-and-equipment-classification-model.md): Unify on `EquipmentStation` + `isPairedDumbbell` across `PlannedExercise`, `recommendedWorkout`, and an extended `ExerciseMetadata` catalog (`exerciseMetadata-v2`, `classifyExercises` batches `<= 25` / `8192` tokens, instance metadata over catalog), deriving lower-compound steps from `movementPattern` and deleting all 6 exercise-name regexes in `deloadMath` plus `LogExerciseSheet`.
- [Structured Load Prescription Model Replacing targetWeight Strings](./TICKET-049-structured-load-prescription-model.md): Replace `targetWeight: string` with required `loadType` (`external | bodyweight | weighted_bodyweight | none`) + numeric `targetWeightKg`, pure numeric clamping/overlay/prompt/priorPrescriptions, a single i18n `formatExerciseLoad` presentation seam, and a clean `ai-sessions-v2` + `training-plan-v3` cutover deleting all weight-string regexes.
- [Structured Target Metric Model Replacing targetReps Duration Heuristics](./TICKET-050-structured-target-metric-model.md): Replace `targetReps: string` with required `targetMetric` (`reps | duration | distance`) + exclusive integer fields (`targetRepsMin`, `targetRepsMax`, `targetDurationSeconds`, `targetDistanceMeters`), strict `PlanAudit`/Zod normalization, a single `formatExerciseTarget` presentation seam, and complete deletion of `upcaster.ts`, `isDuration`, `parseDurationFromRepsString`, and `parseRepRange`.
- [Explicit DeloadProposal Confirmation Flow in Coach Chat](./TICKET-051-explicit-deload-proposal-confirmation-flow.md): Replace silent `startDeload: true` and all 4 EN/DE intent regexes in `isNegatedOrSkepticalDeloadQuestion` with a user-authorized `deloadProposal: { reason }` 1-tap confirmation card (`pending | accepted | superseded`), deterministic client protocol display, 0 ms `DeloadOverlay` activation, and simplified `isDeloadTurn = deloadStatus === "active"`.

## Not yet specified

_(All fog cleared — ready for handoff to consolidated `/to-spec` → `/to-tickets` implementation planning: clean cutovers for `training-plan-v3`, `ai-sessions-v2`, and `exerciseMetadata-v2`; `maxOutputTokens: 8192` + batch cap `<= 25` on `classify` while keeping `8192` on planning/plan-update; `properties` key insertion order aligned with `propertyOrdering` in `schemas.ts`; and deletion of `shouldShowWeekBadge`.)_

## Out of scope

- **`DEFAULT_EXERCISE_ACTIVATION_MAP` (`src/modules/trainingInsights/domain/exerciseMuscleMap.ts`):** Local ~90-entry EN/DE seed cache sitting in front of the `classifyExercises` LLM fallback; kept as a zero-latency cache rather than a semantic-logic blocker.
- **`EQUIPMENT_DE_ALIASES` (`src/modules/profile/domain/equipment.ts`):** One-time legacy Google Sheets German string → canonical preset ID import adapter.
- **Sports science calculation changes:** No changes to `ACWR`, `e1RM`, `VolumeLandmarks`, `FatigueTrigger`, or `DeloadOverlay` physiological rules (`-10%` load / `RPE 6.5` / set-reduction formula) — only replacing their string-parsing inputs with structured domain properties.
