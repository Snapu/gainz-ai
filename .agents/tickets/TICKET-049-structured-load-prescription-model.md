# 49: Structured Load Prescription Model Replacing targetWeight Strings

**Parent:** [Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-046-wayfinder-structured-exercise-schemas-and-coaching-contracts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** [Gemini Structured Output Schema Constraints for Exercise Prescriptions](./TICKET-047-gemini-structured-output-schema-constraints.md), [Exercise Metadata & Equipment Classification Model](./TICKET-048-exercise-metadata-and-equipment-classification-model.md)

## Question

How should Gainz AI replace `targetWeight?: string` and eliminate all duplicated EN/DE bodyweight and pair-weight regexes across 6 files (`_shared/deloadMath.ts`, `trainingInsights/domain/deloadOverlay.ts`, `aiCoach/domain/priorPrescriptions.ts`, `aiCoach/presentation/helpers/aiCoachPageHelpers.ts`, `ai-coach/prompt.ts`, and `WorkoutExerciseCard.vue`)?

Specifically, resolve:

1. **Canonical load model:** Should load prescriptions use an explicit `loadType` / `loadMode` enum (e.g., `external` | `bodyweight` | `weighted_bodyweight` | `unloaded`) paired with numeric `targetWeightKg?: number` (always total combined kg for paired dumbbells, or added external kg for `weighted_bodyweight`), or derive pure/weighted bodyweight solely from `equipmentType === "bodyweight"` + `targetWeightKg`?
2. **Edge post-processing & deterministic progression clamping:** How should `postProcess.ts` (`clampPrescribedLoad`, deload clamping) and `DeloadOverlay` (`projectDeloadWorkout`) operate purely on numeric `targetWeightKg` + load mode without string parsing (`parseNumericTargetWeightKg`, `formatClampedTargetWeight`, `hasExternalTargetWeight`)?
3. **Localized UI rendering & prefill:** How should `WorkoutExerciseCard`, `PlanTab`, `PlanProposalSheet`, `LogExerciseSheet`, and WhatsApp/text plan sharing render pure bodyweight (`t("common.bw")`), weighted bodyweight (`BW + 15 kg`), external load (`64 kg`), and unloaded stretches/cardio solely from structured fields?
4. **Chat history & `priorPrescriptions` cutover:** For existing chat messages stored under `ai-sessions-v1` that still contain legacy `targetWeight: string` inside `recommendedWorkout`, should we perform a clean cutover (bump/reset chat workout payloads or ignore legacy string weights in `priorPrescriptions`) rather than keeping legacy regex parsers alive?

## Resolution

**Decision (explicit `loadType` + numeric `targetWeightKg` — zero weight-string regexes):**

1. **Canonical load model on `PlannedExercise` and `recommendedWorkout`:**
   - Replace `targetWeight?: string` completely with two flat, Gemini-safe fields (per [Gemini Structured Output Schema Constraints for Exercise Prescriptions](./TICKET-047-gemini-structured-output-schema-constraints.md)):
     - `loadType` (required enum): `"external" | "bodyweight" | "weighted_bodyweight" | "none"`.
     - `targetWeightKg?: number` (positive kg; total combined weight for `isPairedDumbbell === true`, or added external load for `weighted_bodyweight`).
   - **Normalization invariants (Zod / `postProcess`):**
     - `loadType === "bodyweight"` or `"none"` always strips `targetWeightKg` to `undefined`.
     - `loadType === "weighted_bodyweight"` without `targetWeightKg > 0` normalizes to `loadType: "bodyweight"` (`targetWeightKg: undefined`).
     - `loadType === "external"` carries positive `targetWeightKg` (may be omitted only for brand-new exercises without history; `DeloadOverlay` may still resolve from logged history when omitted).
2. **Pure numeric math across domain, edge, and prompt (delete all weight-string parsers):**
   - Delete `EXACT_BODYWEIGHT_TARGET_RE`, `WEIGHTED_BODYWEIGHT_TARGET_RE`, `PAIR_WEIGHT_RE`, `RANGE_WEIGHT_RE`, `parseNumericTargetWeightKg`, and `formatClampedTargetWeight` from `_shared/deloadMath.ts`; replace `hasExternalTargetWeight(string)` with a typed check `(loadType === "external" || loadType === "weighted_bodyweight") && (targetWeightKg ?? 0) > 0`.
   - `deloadOverlay.ts` and `postProcess.ts` scale and clamp numeric `targetWeightKg` directly while preserving `loadType` unchanged (`bodyweight` and `none` remain untouched).
   - `priorPrescriptions.ts` reads numeric `ex.targetWeightKg` directly (deleting all 5 duplicated weight regexes).
   - `prompt.ts` formats compact prompt tokens directly from `{ loadType, targetWeightKg }` (`@BW`, `@BW+15kg`, `@64kg`, or omitted for `none`).
3. **Single deep presentation seam (`formatExerciseLoad`) & direct numeric prefill:**
   - Replace `splitWeight`, `parseWeight`, and scattered `"BW + "` string slicing across `aiCoachPageHelpers.ts`, `WorkoutExerciseCard.vue`, `PlanTab`, `PlanProposalSheet`, `WorkoutExerciseList`, and plan sharing with one shared presentation helper `formatExerciseLoad(ex)` backed by existing i18n keys (`t("common.bw")` and `t("common.kg")`):
     - `none` → omitted (no weight badge)
     - `bodyweight` → `t("common.bw")`
     - `weighted_bodyweight` → `${t("common.bw")} + ${kg} ${t("common.kg")}`
     - `external` → `${kg} ${t("common.kg")}` (with `(2 × ${kg / 2} ${t("common.kg")})` secondary label in `WorkoutExerciseCard` when `isPairedDumbbell === true`)
   - `LogExerciseSheet` prefills numeric `ex.targetWeightKg` directly (`null`/empty for `bodyweight` and `none`).
4. **Clean storage cutover (`ai-sessions-v2` alongside `training-plan-v3`):**
   - Bump `ai-sessions-v1` → `ai-sessions-v2` (clearing `ai-sessions-v1` on load), matching the `training-plan-v2` → `v3` cutover so `priorPrescriptions`, `WorkoutExerciseCard`, and chat history never encounter legacy string-weight payloads.

**Glossary updated:** Added `LoadPrescription` to `GLOSSARY.md`.
