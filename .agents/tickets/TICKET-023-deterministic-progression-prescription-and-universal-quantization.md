# 23: Deterministic ProgressionPrescription & Universal Weight Quantization

**Parent:** Coach Progressive Overload Overhaul  
**Labels:** `ready-for-agent`, `tracer-bullet`, `domain`  
**Blocked by:** none  
**Status:** done

**What to build:** Move progressive overload math and equipment-aware weight quantization out of the LLM prompt into pure, unit-tested `trainingInsights/domain` primitives (`ProgressionPrescription`, `resolveProgressionStepKg`, RIR-adjusted `computeTargetWeight`, and guarded `rpeOverloadReady`).

## Acceptance Criteria

- [x] `exerciseMuscleMap.ts` maps missing common exercises (including `"Seated Cable Row"`, `"Kabelrudern"`, `"Seitheben mit Kurzhanteln"`, `"Hammer Curls"`, `"Hammer Curls mit Kurzhanteln"`), exposes `inferExerciseEquipment` / `isDumbbellExercise`, and provides `resolveProgressionStepKg` (history-derived step first with equipment-aware minimums so dumbbells never get `< 2 kg` total, 1-kg pin machines and non-standard bar offsets stay accurate, and cold-start fallbacks apply cleanly).
- [x] `e1rm.ts` updates `computeTargetWeight` to use RIR-adjusted Zourdos (%1RM) for ≤12 reps and effective-rep Mayhew for >12 reps with configurable `stepKg`, and guards `rpeOverloadReady` against sharp inter-set rep drops / below-floor sets.
- [x] `progression.ts` computes deterministic `ProgressionPrescription` (`increase_load`, `push_reps`, `hold`, `reduce_load`, `swap`, `deload`) and `ExerciseAdherence` (`exceeded`, `met`, `missed_reps`, `missed_floor`, `weight_adjusted`, `no_prior_target`) using Classic Double Progression + Floor-Breach Guard (forbidding load jumps when ≥50% of sets fall below `R_min`, e.g. `6-5-5` in `6-10`).
- [x] Behavioural unit tests in `progression.test.ts`, `e1rm.computeTargetWeight.test.ts`, and `exerciseMuscleMap.classification.test.ts` pass alongside `architecture.boundaries.test.ts`.
