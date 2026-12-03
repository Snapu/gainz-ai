# 24: Per-Exercise Adherence Closed-Loop, Coach Guardrails & Dumbbell Hint UI

**Parent:** Coach Progressive Overload Overhaul  
**Labels:** `ready-for-agent`, `tracer-bullet`, `domain`, `infrastructure`, `edge`, `presentation`  
**Blocked by:** TICKET-023  
**Status:** done

**What to build:** Wire per-exercise `PriorPrescriptionTarget` extraction and `ProgressionPrescription` into `CoachActionRequestDto`, surface compact progression & adherence facts on every coach turn (eliminating follow-up log amnesia), enforce hard weight guardrails and realistic isolation rest intervals in `postProcess.ts`, add epistemic humility directives to `prompt.ts`, and display a subtle `(2 × X kg)` hint for dumbbell exercises in `WorkoutExerciseCard.vue` while preserving total weight everywhere underneath.

## Acceptance Criteria

- [x] `LocalStorageMessageRepository.loadAllSessions()` and `extractPriorPrescriptions` (`aiCoach/domain/priorPrescriptions.ts`) extract the latest per-exercise `recommendedWorkout` target before today (falling back to `activePlan`).
- [x] `requestCoachingAdvice.ts` computes `ProgressionPrescription` & `ExerciseAdherence` per exercise and attaches `progression` onto `CoachActionRequestDto.insights.e1rm`.
- [x] `supabase/functions/ai-coach/schemas.ts`, `prompt.ts`, and `index.ts` validate `progression`, render `last:`, `was:`, and `NEXT:` tokens on every turn `# exercises` is included (including follow-ups), omit conflicting `rpe_trigger:overload_ready`, and enforce epistemic humility + `recommendedWorkout` correction on user pushback.
- [x] `supabase/functions/ai-coach/postProcess.ts` enforces deterministic weight caps when `allowWeightIncrease === false` (unless the user explicitly requested heavier weight, never triggered by skeptical questions), records `GuardrailOverride` entries, and allows `60–120s` rest for isolation exercises.
- [x] `WorkoutExerciseCard.vue` renders a read-only `(2 × X kg)` hint for dumbbell exercises while keeping `targetWeight`, logging, and Sheets storage strictly total weight.
- [x] `pnpm test:unit`, `pnpm type-check`, and `pnpm lint` pass with zero boundary violations.
