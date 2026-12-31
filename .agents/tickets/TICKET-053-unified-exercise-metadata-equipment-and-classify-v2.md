# 53: Unified ExerciseMetadata, EquipmentStation, isPairedDumbbell & Classify v2

**Parent:** [52: Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-052-spec-structured-exercise-schemas-and-coaching-contracts.md)  
**What to build:** Replace all exercise-name equipment, bilateral-dumbbell, and lower-body-compound regexes across deload math, progression calculations, workout cards, and the logging sheet with a unified `ExerciseMetadata` catalog (`EquipmentStation`, `ExerciseMovementPattern`, `isPairedDumbbell`) backed by coaching responses, typed seed entries, and an upgraded chunked `classify` action — delivering accurate paired vs. single dumbbell cues, unilateral-safe load steps, and language-independent behavior across all locales.

**Blocked by:** None (can start immediately)

**Status:** done

## Acceptance Criteria

- [ ] Canonical structural enums (`EquipmentStation`, `ExerciseMovementPattern`, `LoadType`, `TargetMetric`) live in the `sharedKernel` domain layer with zero circular imports; both zero-import shared Edge math modules declare matching literal unions locked 1:1 by the client↔edge contract-parity test suite, and the duplicate `ExerciseEquipmentType` (`cable_machine`) union is removed.
- [ ] Both `PlannedExercise` and `recommendedWorkout` require `equipmentType` and expose optional `isPairedDumbbell` (stripped to `undefined` in Zod whenever `equipmentType !== "dumbbell"`).
- [ ] Fallback load-step and deload-load calculations accept structured metadata (`equipmentType`, `movementPattern`, `isPairedDumbbell`, `isUnilateral`) instead of an exercise name string: unilateral lower-body compounds step in `2.5 kg`, bilateral barbell lower-body compounds switch to `5 kg` at `>= 80 kg`, `cable` and `machine` share the `5 kg` (bilateral lower `>= 80 kg`) / `2.5 kg` tier, `other` defaults to `2.5 kg`, and `isHeavyAxialCompound` excludes `machine` and `bodyweight` stations.
- [ ] All six exercise-name regexes and name-inference functions are deleted from shared deload math, and the inline dumbbell-name regex is deleted from the exercise logging sheet.
- [ ] `ExerciseMetadata` extends `MuscleActivation` with `equipmentType`, `movementPattern`, and `isPairedDumbbell`: all ~90 static seed entries are annotated with typed metadata, storage loading validates every metadata field at the ACL boundary, coaching-advice learning stores full metadata, and the local cache cuts over cleanly to `exerciseMetadata-v2` (actively deleting legacy `exerciseMuscleMap`).
- [ ] The Edge `classify` action and client `classifyExercises` adapter return `equipmentType`, `movementPattern`, and `isPairedDumbbell` with `maxOutputTokens: 8192` and a server batch limit `<= 30`; the client classifies unknown historical exercises sequentially in chunks of `<= 25` and persists each chunk immediately so partial progress survives quota or network interruptions.
- [ ] Active exercise-instance metadata always takes precedence over the name-keyed `ExerciseMetadata` catalog: the logging sheet receives `isPairedDumbbell` in its prefill data (honored while the exercise name matches the prefilled exercise, falling back to the catalog for typed off-plan names), displays a live `(2 × halfKg)` preview next to the paired-dumbbell hint strictly when `isPairedDumbbell === true`, and unknown offline custom exercises rely on observed logged weight steps first (else conservative `2.5 kg`) with zero name-regex fallback.
- [ ] All unit, Deno edge, contract-parity, type-check, lint, and DDD architecture-boundary tests pass.
