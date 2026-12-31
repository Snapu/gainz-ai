# 48: Exercise Metadata & Equipment Classification Model

**Parent:** [Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-046-wayfinder-structured-exercise-schemas-and-coaching-contracts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** _(none)_

## Question

How should Gainz AI model, source, cache, and consume canonical exercise metadata so that all 6 EN/DE exercise-name regexes in `supabase/functions/_shared/deloadMath.ts` (`DUMBBELL_PATTERN`, `INHERENT_DUMBBELL_PATTERN`, `SINGLE_DUMBBELL_PATTERN`, `BODYWEIGHT_PATTERN`, `CABLE_MACHINE_PATTERN`, `LOWER_COMPOUND_RE`) and `/kurzhantel|dumbbell/i` in `LogExerciseSheet.vue` are eliminated completely?

Specifically, resolve:

1. **Bilateral vs. Single Dumbbell representation:** `isUnilateral` (one limb at a time) does not separate 1-dumbbell bilateral lifts (e.g., Goblet Squat, Dumbbell Pullover) from 2-dumbbell unilateral lifts (e.g., Bulgarian Split Squat with Dumbbells). What exact canonical property (e.g., `dumbbellCount` / `isPairedDumbbell` / `loadConfiguration`) should represent single- vs. paired-dumbbell loading for both `(2 × halfKg)` display (`WorkoutExerciseCard`) and fallback load-step thresholds (`12 kg` vs. `24 kg` in `deloadMath` / `resolveProgressionStepKg`)?
2. **`recommendedWorkout` schema parity:** Should `equipmentType` (and the paired-dumbbell field when applicable) become required on `recommendedWorkout` items just as `equipmentType` is required on v2 `PlannedExercise`?
3. **Historical & off-plan `ExerciseLog`s (`exerciseMuscleMap` & `classifyExercises`):** `resolveProgressionStepKg` (`trainingInsights/domain/exerciseMuscleMap.ts`) and `LogExerciseSheet.vue` operate on exercise names that may not exist in the current `TrainingPlan` (historical Sheets logs or free/off-plan workouts). Should we extend `classifyExercises` + the local `exerciseMuscleMap` store to persist structured `ExerciseMetadata` (`equipmentType`, `movementPattern`, paired-dumbbell flag) alongside muscle activations, and how should unclassified exercises behave before classification finishes?
4. **Lower-compound step-size tier:** Can `LOWER_COMPOUND_RE` be replaced purely by canonical `movementPattern` (`compound_squat` | `compound_hinge`) and `ExerciseCategory` (`lower-compound`), and where does the shared mapping live across `trainingInsights` and `_shared/deloadMath.ts`?

## Resolution

**Decision (unified `ExerciseMetadata` model — zero exercise-name regexes):**

1. **Single canonical equipment enum + explicit `isPairedDumbbell` flag:**
   - Unify `_shared/deloadMath.ts` and `_shared/planMath.ts` onto one canonical `EquipmentStation` enum (`barbell` | `dumbbell` | `cable` | `machine` | `bodyweight` | `other`), deleting the duplicate `ExerciseEquipmentType` (`"cable_machine"`) type.
   - Model single- vs. paired-dumbbell loading with an explicit boolean `isPairedDumbbell` (`true` only when `equipmentType === "dumbbell"` and two dumbbells are held simultaneously, e.g., DB Incline Press, Lateral Raises, Bulgarian Split Squat; `false`/omitted for single-DB lifts like Goblet Squat, Single-Arm Row, Pullover, and all non-dumbbell lifts).
   - `isPairedDumbbell === true` drives all three consumers deterministically: `(2 × halfKg)` display in `WorkoutExerciseCard`, the `"Total weight (both dumbbells)"` hint in `LogExerciseSheet` (fixing the bug where single-dumbbell lifts showed the paired hint), and the `12 kg` vs. `24 kg` dumbbell step-size threshold in `deloadMath` / `resolveProgressionStepKg`.
   - Step-tier mapping for `EquipmentStation`: `cable` and `machine` use the former `cable_machine` tier (`5 kg` for lower compound `>= 80 kg`, else `2.5 kg`; `minObserved: 1 kg`); `other` uses conservative `2.5 kg` (`minObserved: 1 kg`); `barbell`, `dumbbell`, and `bodyweight` retain their existing numeric tiers.
2. **Full schema parity on `PlannedExercise` and `recommendedWorkout`:**
   - Require `equipmentType` on both `PlannedExercise` and `recommendedWorkout`, and expose `isPairedDumbbell` on both (with prompt guidance to always set it when `equipmentType === "dumbbell"`).
   - Refactor `resolveFallbackDeloadStepKg` and `computeFallbackDeloadLoadKg` in `_shared/deloadMath.ts` to accept structured exercise metadata (`equipmentType`, `movementPattern`, `isPairedDumbbell`) instead of `exerciseName: string`.
3. **Unified `ExerciseMetadata` catalog (`exerciseMuscleMap` + `classifyExercises` + clean `v2` cache):**
   - Extend `MuscleActivation` into `ExerciseMetadata` carrying `primaryMuscle`, `secondaryMuscles`, `equipmentType`, `movementPattern`, and `isPairedDumbbell`.
   - Annotate the ~90 static seed entries in `DEFAULT_EXERCISE_ACTIVATION_MAP` with typed metadata (zero regexes).
   - Extend `learnFromCoachingAdvice` (learning from every `TrainingPlan` and `recommendedWorkout`) and `classifyExercises` / `classify.ts` (for historical and off-plan `ExerciseLog`s, raising `maxOutputTokens` to `8192` and chunking client batches to `<= 25` per [Gemini Structured Output Schema Constraints for Exercise Prescriptions](./TICKET-047-gemini-structured-output-schema-constraints.md)).
   - Perform a clean `localStorage` cutover to `exerciseMetadata-v2` (discarding old muscle-only `exerciseMuscleMap` entries so historical logs re-classify once with full metadata).
   - **Precedence rule:** Explicit metadata on an active `PlannedExercise` or `RecommendedExercise` instance always takes precedence over the name-keyed `ExerciseMetadata` catalog; the catalog serves historical logs (`resolveProgressionStepKg`) and free-typed off-plan entries (`LogExerciseSheet`).
4. **Strict zero-regex fallback for unknown/offline custom exercises:**
   - When an exercise is not yet in any plan or catalog (e.g., brand-new custom exercise logged offline), never fall back to name regexes: `resolveProgressionStepKg` still uses observed logged weight steps (`findSmallestObservedStep`) first and defaults to conservative `2.5 kg` without history; `(2 × halfKg)` and the paired-dumbbell hint stay opt-in until `isPairedDumbbell === true` is known.
5. **Delete all 6 name regexes & `LOWER_COMPOUND_RE`:**
   - Derive `isLowerBodyCompound` deterministically from `movementPattern === "compound_squat" || movementPattern === "compound_hinge"` (and `ExerciseCategory === "lower-compound"` in `trainingInsights`, updating `classifyExercise` to prefer `movementPattern` before falling back to muscle-activation heuristics for external inputs).
   - Delete `DUMBBELL_PATTERN`, `INHERENT_DUMBBELL_PATTERN`, `SINGLE_DUMBBELL_PATTERN`, `BODYWEIGHT_PATTERN`, `CABLE_MACHINE_PATTERN`, `LOWER_COMPOUND_RE`, `inferExerciseEquipment`, `isDumbbellExercise`, and `isBilateralDumbbellExercise` from `_shared/deloadMath.ts`, and delete `/kurzhantel|dumbbell/i` from `LogExerciseSheet.vue`.

**Glossary updated:** Added `ExerciseMetadata` to `GLOSSARY.md`.
