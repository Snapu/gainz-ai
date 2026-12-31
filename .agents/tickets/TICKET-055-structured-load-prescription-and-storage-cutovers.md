# 55: Structured LoadPrescription End-to-End & Clean v3/v2 Storage Cutovers

**Parent:** [52: Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-052-spec-structured-exercise-schemas-and-coaching-contracts.md)  
**What to build:** Replace free-text `targetWeight` strings and every duplicated English/German bodyweight and pair-weight regex across Edge schemas, deload math, `DeloadOverlay`, prior prescriptions, prompt formatting, workout cards, plan views, and the logging sheet with a structured `LoadPrescription` (`loadType` + numeric `targetWeightKg`) backed by one deep localized presentation seam and clean `training-plan-v3`, `ai-sessions-v2`, and `ai-coach:pending-request-v2` storage cutovers.

**Blocked by:** [53: Unified ExerciseMetadata, EquipmentStation, isPairedDumbbell & Classify v2](./TICKET-053-unified-exercise-metadata-equipment-and-classify-v2.md)

**Status:** done

## Acceptance Criteria

- [x] `targetWeight` strings are removed from `PlannedExercise`, `recommendedWorkout`, client ACLs, repositories, and Edge schemas, replaced by required `loadType` (`external` | `bodyweight` | `weighted_bodyweight` | `none`) and optional `targetWeightKg` (loose-parsed as finite nullable number before stripping `<= 0`, stripping on `bodyweight`/`none`, and normalizing `weighted_bodyweight` without `> 0` to `bodyweight`).
- [x] `planning` and `allowPlanUpdate` turns raise `maxOutputTokens` to `12288`, and the root `CoachingAdvice` schema constructs `properties` keys in the exact same insertion order as `propertyOrdering` (keeping `trainingPlan` first when present and `deloadProposal` after `coachMessage`/`scratchpad`).
- [x] Prompt and schema instructions classify unweighted isometric holds (Plank, Wall Sit, L-Sit, Dead Hang) as `loadType: "bodyweight"`, unloaded stretches/ergometers as `loadType: "none"`, and explicitly forbid prescribing counterweight-assisted machines as `loadType: "external"` with positive counterweight kg.
- [x] Shared deload math, `DeloadOverlay`, Edge post-processing, prior-prescription extraction, and prompt serialization operate purely on `{ loadType, targetWeightKg }` with all weight-string regexes and formatters deleted: `DeloadOverlay` never backfills historical weights onto `bodyweight` or `none` exercises, bypasses the `15%` light-isolation step-hold for `weighted_bodyweight` (stepping low added loads down toward transient `bodyweight`), and preserves bodyweight load labels while still deloading working sets (`~-45%`) and `RPE` (`6.5`).
- [x] One deep presentation seam (`formatExerciseLoad` in `aiCoach` presentation helpers) drives localized load display across workout cards, plan rows, proposal previews, and plan sharing (omitted for `none`, `common.bw` for `bodyweight`, `BW + X kg` for `weighted_bodyweight`, `X kg` + `(2 × halfKg)` when `isPairedDumbbell === true` for `external`), deleting `splitWeight` and `parseWeight`.
- [x] The exercise logging sheet receives `loadType` in its prefill data, prefills numeric `targetWeightKg` directly (`null` for `bodyweight`/`none`), and hides the empty `Weight` input by default on `bodyweight`/`none` exercises while retaining the 1-tap `+ Weight` chip.
- [x] Local storage performs clean cutovers to `training-plan-v3`, `ai-sessions-v2`, and `ai-coach:pending-request-v2`, actively deleting orphaned legacy keys (`training-plan-v2`, `ai-sessions-v1`, `ai-coach:pending-request`) and stale completion/deload/dailySelection state on load.
- [x] All unit, Deno edge, contract-parity, type-check, lint, and DDD architecture-boundary tests pass.
