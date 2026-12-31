# Structured Exercise Schemas, Language-Independent Contracts & Clean Schema Cutovers

**Status:** accepted  
**Date:** 2026-12-31

We replaced all natural-language regular expressions and free-text string parsers across exercise classification, load prescription, rep/duration/distance targets, deload activation, and week-badge rendering with flat, canonical enums and numeric fields enforced via Gemini Structured Outputs (`EquipmentStation`, `ExerciseMovementPattern`, `LoadPrescription`, `TargetMetric`, `DeloadProposal`) and clean local-storage cutovers (`training-plan-v3`, `ai-sessions-v2`, `ai-coach:pending-request-v2`, `exerciseMetadata-v2`).

## Context

Previously, six bilingual exercise-name regexes inferred equipment/paired dumbbells, six sites re-parsed localized weight strings (`"Bodyweight"`, `"2x20kg"`), duplicated upcasters parsed duration/distance strings out of `targetReps`, four DE/EN intent regexes guarded silent chat deload auto-activation (`startDeload`), and a week-prefix regex hid duplicate week badges. Every new language or non-standard exercise name broke progression, deload math, or UI rendering.

## Decision

1. **Zero natural-language regexes for semantic domain properties** (codified in `.agents/AGENTS.md` #6): every exercise carries canonical `movementPattern`, `equipmentType`, `isPairedDumbbell`, `isUnilateral`, `loadType`, `targetWeightKg`, and `targetMetric` (`reps` | `duration` | `distance` with exclusive integer bounds `1–100` reps / seconds / meters).
2. **Causal Gemini schema ordering & flat enums**: exercise properties emit classification fields before dosage/load/rest via explicit `propertyOrdering`, avoiding `oneOf`/`anyOf` FSM explosion; loose-parse-then-normalize lives in one shared zero-import helper (`_shared/planMath.ts`) imported by both Edge and client ACLs, while missing target metrics on `trainingPlan` route to `PlanAudit` (`"missing_target_metric"`) for single-model `gemini-3.8-flash` repair.
3. **Modality decoupled from measurement unit**: `isCardioOrMobilityExercise` checks strictly `movementPattern ∈ {"cardio", "mobility_stretch"}` with unloaded `loadType`, so unweighted isometric resistance holds (Plank, Wall Sit, Dead Hang) accrue planned volume, `SessionCompletion`, and deload reductions.
4. **Explicit user-authorized `DeloadProposal`**: silent `startDeload` auto-activation is removed in favor of a 1-tap confirmation card (`DeloadProposalCard`) with mid-workout guard and 0 ms `DeloadOverlay` projection.
5. **Clean storage cutovers over legacy fallbacks**: `upcaster.ts`, `parseRepRange`, and `shouldShowWeekBadge` are deleted; pre-v3 local plans and legacy chat/cache keys are discarded on load with a one-time localized info toast prompting plan regeneration.

## Considered Options

- **Dual-read legacy fallback adapters (`v2` + `v3`)**: rejected because keeping regex upcasters and free-text weight parsers alive indefinitely re-introduces the exact maintenance and multi-language bug surface we set out to eliminate.
- **Strict JSON Schema `oneOf` discriminated unions per `TargetMetric`/`LoadType`**: rejected because Gemini Structured Outputs suffer FSM state explosion and degraded latency on nested `oneOf` unions; flat enums + deterministic post-parse normalization achieve equivalent type safety at minimal token/FSM cost.

## Consequences

- **Strict Edge-first deployment ordering (hard operational constraint)**: the `ai-coach` Supabase Edge Function **must** be deployed before the Web/Capacitor client. Deploying the client first causes 100% client Zod ACL rejection against legacy Edge responses. Old clients still running briefly after an Edge-first deploy will not crash, but will display blank rep/weight cells until reloaded — deploy Edge and Web back-to-back.
- **Returning users on pre-v3 plans**: their legacy `training-plan-v2` is cleared cleanly on first launch with a one-time notification toast to regenerate a fresh audited v3 plan.
