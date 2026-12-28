# 40: TrainingInsights Detraining Step-Back & 04:00 TrainingDay Alignment

**Parent:** _(Independent follow-up surfaced during Council Review of [TICKET-035](./TICKET-035-spec-deterministic-session-selection-and-swappable-workouts.md))_  
**Labels:** `follow-up`, `needs-refinement`, `domain`  
**Blocked by:** [36: Deterministic Plan Core, TrainingDay, Explicit SessionCompletion & Zod Storage](./TICKET-036-deterministic-plan-core-training-day-and-session-completion.md) _(for shared `TrainingDay` primitive)_  
**Status:** not-ready

**What to build:** _(Draft — requires refinement before implementation)_ Close the two remaining physiological edge cases outside `TICKET-035`'s scope inside `trainingInsights`:

1. **Detraining step-back in `ProgressionPrescription`:** Extend `computeProgressionPrescription` (and `computeNonE1rmExerciseProgression`) so a prolonged training gap (`gapSinceLatestMs >= 14 days`) outside `PostDeloadReentry` suppresses `increase_load`, caps `targetRpe` around `7.5`, and applies a stepped quantized load reduction (e.g., `-5%` for 14–27 days, `-10%` for `>= 28` days) to align deterministic `NEXT:` prescriptions with the Coach prompt's detraining re-acclimation directive.
2. **`04:00` `TrainingDay` alignment across `trainingInsights`:** Align daily log bucketing (`getLocalDayIndex`) across `ACWR`, `VolumeLandmarks`, and `FatigueTrigger` with `sharedKernel`'s `TrainingDay` (`04:00` local cutoff) so a single late-night workout crossing `00:00` (`23:30 → 00:20`) is never split into two separate training days (preventing inflated `frequencyPerWeek` and false-positive `sustainedHighRpe`).

## Open Questions to Refine Later

- [ ] Confirm exact detraining thresholds (`14d` vs `21d` vs `28d`), load step-back percentages (`-5%` / `-10%`), and whether `reasonCode` adds a new semantic union member (e.g., `"detraining_reacclimation"`) across client & Edge `schemas`.
- [ ] Verify whether aligning `getLocalDayIndex` to `04:00` affects Mon–Sun `isoWeekSets` or `DeloadCheckIn` active-week boundaries and `imputableDeloadDays` boundary tests.
- [ ] Run `/grilling` + `/council-review` on the exact formulas before flipping status to `ready-for-agent`.
