# ADR-0005: Deterministic Deload Authority, Explicit Deload Logs, and Unified Phase Read-Models

- **Status**: Accepted
- **Date**: 2026-12-23
- **Deciders**: Product Owner, Council Review Triad (Elite Coach, Sports Science Professor, Principal AI Architect)

---

## 1. Context & Problem Statement

Early deload iterations suffered from four structural failure modes that repeatedly produced cross-tab contradictions and edge-case bugs:

1. **Retroactive Timestamp-Range Guessing on Logs**: Because `ExerciseLog` did not record whether a set was lifted under a deload protocol, 9+ modules independently compared `log.loggedAt` against `DeloadPhase[]` ranges (`>` vs. `>=`, `excludeRanges` vs. `closedDeloadWindows` vs. `prefillExcludeRanges`) and failed to split same-day normal vs. deload sets in session grouping, past history, charts, and Coach prompt logs.
2. **Fragmented Deload Resolution & Secondary UI Overlays**: `HomeTab`, `PlanTab`, `CoachTab`/DTO, `LogExerciseSheet`, progression charts, and `InsightsTab` independently computed phase windows, rotation, and stale Coach checks, while a secondary client-side `PostDeloadReentry` RPE overlay silently diverged `HomeTab` from `PlanTab`.
3. **Unbounded Bilingual NLP Regexes in `postProcess.ts`**: Letting the LLM emit deload numbers and inferring athlete intent (pain, set reduction, overrides, negation, heavier weight) from raw EN/DE text via regexes produced an infinite tail of phrasing edge cases.
4. **Duplicated Deload Math Across Vite and Deno**: Maintaining a hand-mirrored copy (`supabase/functions/ai-coach/deloadMath.ts` vs. `src/modules/trainingInsights/domain/*`) risked silent drift between client overlays and server-side Coach enforcement.

---

## 2. Decision

### 1. Explicit Immutable `ExerciseLog.isDeload` (Zero Timestamp-Range Log Fallback)

- Every newly logged `ExerciseLog` persists an explicit immutable boolean `isDeload` (`true` when logged during an active `DeloadPhase`, `false` otherwise), added non-destructively to Google Sheets via `ensureSheetHeaders`.
- **Single universal rule (zero fallback)**: `log.isDeload === true` is the sole truth for whether a logged set is a deload set across `e1RM`, `ACWR`, `Progression`, `Fatigue`, `DeloadOverlay`, `LogSheet`, `exerciseProgression`, `PastSessions`, `workoutSession`, `evaluateCompletedSessions`, `TrainingPhaseSnapshot`, and `requestCoachingAdvice`. Unlabeled historical rows (`undefined`) are treated as normal (`false`); `isInExcludeRanges` and `isDeloadLog` range fallbacks are deleted.
- **Calendar-only use of `DeloadPhase[]` ranges**: Phase date windows (`excludeRanges`) are used strictly for non-log calendar concerns: (1) freezing the `TrainingPlan` cycle clock during a deload week, (2) imputing zero-log rest days in `ACWR` / `VolumeLandmarks`, and (3) marking pre-deload / ended-deload Coach chat cards stale.
- **One universal rule for `< 72h` cancelation**: Light sets physically logged during an active deload stay `isDeload: true` even if the deload is later canceled `< 72h`. They never pollute `e1RM`, `ACWR`, `VolumeLandmarks`, `LogSheet` working-weight prefill, or normal set counters, while the `TrainingPlan` cycle and active-week streak stay untouched.
- `groupLogsIntoSessions`, `exerciseProgression`, `PastSessions`, and `prompt.ts` (`compactLogs`) split normal vs. deload sets cleanly on `Boolean(log.isDeload)` so same-day transitions never merge under one session or `[deload]` label.

### 2. Single Pure Shared Deload Math Module (`supabase/functions/_shared/deloadMath.ts`)

- All deterministic deload formulas (`computeDeloadTargetSets`, `computeDeloadLoadKg`, equipment inference, fallback step tiers, weight parsing/formatting, pure timed/distance detection) live in **one** zero-import, runtime-free TypeScript file at `supabase/functions/_shared/deloadMath.ts`.
- **Why this physical path**: Supabase CLI only bundles files inside `supabase/functions/` during `supabase functions deploy`. Keeping the Edge Function authoritative (`ADR-0001`, `ADR-0003`) with immediate fixes without iOS/Capacitor App Store lag outweighs the directory path of importing a zero-dependency math module via `@shared-edge/deloadMath`.
- `src/modules/architecture.boundaries.test.ts` strictly enforces zero imports and no `Deno.` / runtime / network tokens in `supabase/functions/_shared/deloadMath.ts`, and restricts `@shared-edge/deloadMath` imports to `src/modules/trainingInsights/domain/`.

### 3. Two-Layer Domain Read-Model (`DeloadPhaseContext` → `TrainingPhaseSnapshot`)

To preserve strict acyclic DDD layering (`deload` ← `trainingLogs`/`trainingInsights` ← `aiCoach`):

1. **`DeloadPhaseContext` (`src/modules/deload/domain`)**: Pure point-in-time derivation from `(history, now)` exposing `status`, `isActive`, `latestPhase`, `activePhase`, `lastCompletedPhase`, `activeRange`, `excludeRanges`, `isInPostDeloadReentry`, `daysSinceDeloadEnd`, `currentDay`, `daysRemaining`, `progressPercent`, `targetEndsAt`, `isReadyToComplete`, `canCompleteEarly`, `defaultRpe` (`6.5` active deload, `8.5` normal), `filterPhaseLogs`, `isTimestampInActiveDeload`, `getTimestampStaleReason`, and `clampSessionBoundary`. Consumed by `trainingInsights`, `aiCoach`, and `LogExerciseSheet` (`PastSessions`, `exerciseProgression`, and `exerciseLogsStore` read `log.isDeload === true` directly without needing `DeloadPhaseContext`).
2. **`TrainingPhaseSnapshot` (`src/modules/aiCoach/domain`)**: Pure composition of `(plan, baseCompletedSessions, deloadContext, logs, learnedMuscleMap, coachCard/resolveCoachCard, planViewMode)` exposing `basePlan`, `isDeloadOverlayActive`, `phaseLogs`, `currentSession`, `sessionStartBoundaryMs`, `progressionBoundaryMs`, `currentSessionDateIso`, `todaysLogs`, `deloadRotation`, `effectiveCompletedSessions`, `nextSession`, `todayTargetSession`, `activeSessionIndex`, `displayedSessions`, `coachCardStaleReason`, `effectiveCoachWorkout`, and `activeWorkout`. Consumed by `HomeTab`, `PlanTab`, `aiOrchestratorStore`, and `requestCoachingAdvice` (`CoachTab` consumes `deloadStore.phaseContext` for active/stale message status).
- `src/modules/architecture.boundaries.test.ts` forbids presentation views, composables, components, and helpers from calling low-level deload helpers (`getDeloadExcludeRanges`, `filterLogsForDeloadPhase`, `isInExcludeRanges`, `projectDeloadWorkout`, etc.) directly.

### 4. Structured `PrescriptionMode` Instead of Bilingual NLP Regexes

- Every `PlannedExercise` emitted by the AI Coach carries an explicit `prescriptionMode?: "standard" | "pain_modified" | "user_override"` (default `"standard"`), replacing all EN/DE deload-intent and heavier-weight regex parsers in `supabase/functions/ai-coach/postProcess.ts`:
  - **`"standard"`**: System deterministically enforces deload targets (sets, `-10%` observed-step load, `RPE 6.5`) during active deload / `startDeload: true`, and normal progression ceilings outside deload.
  - **`"pain_modified"`**: System permits lower sets, load, or RPE, while strictly capping upward at standard deload targets (`RPE <= 6.5` during deload) or `progression.prescribedWeightKg` outside deload (even when `allowWeightIncrease` is true).
  - **`"user_override"`**: System respects explicit athlete-requested changes; during deload, values are capped at regular base-plan / pre-deload working sets, loads, and `RPE 8.5`.
- Only the compact `isNegatedOrSkepticalDeloadQuestion` guard remains for `startDeload: true` because `aiOrchestratorStore` auto-activates a deload upon receiving `startDeload: true`.
- **Coach Transparency & Context Completeness**:
  - When server guardrails clamp an LLM-emitted deload workout (`deloadAdjusted: true`), `CoachTab` renders a subtle notice explaining that deload targets were deterministically aligned so the workout card never silently contradicts the Coach's prose.
  - Follow-up athlete questions (`safeQuestion`) include recent `# logs` (with `[deload]` tags) so the Coach can accurately inspect and answer questions about recent sessions (e.g., why a prior deload workout was logged).
  - Weighted timed/distance and high-rep (>20 reps) exercises that lack e1RM entries receive deterministic non-e1RM progression prescriptions (`computeNonE1rmExerciseProgression`) so deload/re-entry targets apply uniformly across all weighted movements.

### 5. Immutable Base Plan, Pause-Aware Clock, Auto Week-1 Restart, and Coach-Only `PostDeloadReentry`

- Persisted `TrainingPlan` records **always** store normal working targets (`RPE 8.5` default), even when created or edited mid-deload (`restoreBasePlanDeloadLeaks`). Active deloads project `DeloadOverlay` transiently and advance split rotation ephemerally via `DeloadRotation`.
- Client UI has **exactly two modes**: Normal or Active Deload (`DeloadOverlay`). `PostDeloadReentry` (`RPE 7.5`, `allowWeightIncrease: false`) is governed strictly in `progression.ts` and the AI Coach (+ transition banner), with **no** secondary client-side RPE overlay mutating base plan displays.
- `TrainingPlan.isInCurrentCycle`, `isExpired`, and `getCurrentWeekNumber` accept `pausedRanges` (`excludeRanges`) so active deloads never trigger silent rollovers. Completing a deload (`>= 72h`) restarts the plan at Week 1 (`restartCycle(completedPhase.endsAt)`); canceling (`< 72h`) preserves prior plan progress.

### 6. Canonical Same-Day Transition Matrix

All surfaces conform to this truth table when logs already exist on the same calendar day:

| # | Same-Day Transition | Training Tab (`HomeTab`) | Plan Tab (`PlanTab`) | Coach (`CoachTab` & DTO) | LogSheet, Chart & Past Sessions |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Normal sets logged (`isDeload: false`) → Deload started** | Pre-deload sets do **not** count toward deload progress; session starts fresh with deload targets (45-min timer does not cross phase boundary) | Shows `DeloadOverlay`; `UP NEXT` starts at next scheduled session | Same-day pre-deload Coach card marked **stale**; DTO sends `deloadActive` + pre-deload baselines; `compactLogs` splits normal vs. `[deload]` lines | LogSheet prefills deload target (`-10%`, RPE 6.5); chart & Past Sessions split normal vs. deload sessions |
| **2** | **Deload sets logged (`isDeload: true`) → Canceled `< 72h`** | `isDeload: true` sets stay deload logs (normal targets start fresh at `0/N`); pre-deload plan progress preserved | Base plan without overlay; pre-deload progress intact | Same-day deload Coach card marked **stale**; Coach resumes normal programming | LogSheet skips `isDeload: true` and prefills regular working weight (`RPE 8.5`); chart & Past Sessions keep light sets clearly tagged as Deload |
| **3** | **Deload sets logged (`isDeload: true`) → Completed `>= 72h`** | Completed deload logs stay excluded from new Week 1 (`0/N`); base plan shown until Coach issues Reentry (`RPE 7.5`) workout | Auto-restarts at **Week 1, Session 1** (`0/N`) | Same-day deload Coach card marked **stale**; Coach prescribes `PostDeloadReentry` (`RPE 7.5`) | LogSheet skips `isDeload: true` and prefills pre-deload working weight; chart & Past Sessions split deload sets from new Week 1 sets |
| **4** | **Normal sets logged → `< 45 min` gap (no phase change)** | Active session remains seamlessly open (`mid-workout`) | Reflects in-progress session | Current Coach card remains valid | LogSheet prefills active working set |

---

## 3. Considered Options

- **Pure timestamp-range inference without `ExerciseLog.isDeload`**: Rejected because retroactive range matching caused persistent boundary (`>` vs. `>=`), canceled-deload prefill, and same-day session-merging hacks across 9 modules.
- **Secondary client-side `PostDeloadReentry` RPE overlay on HomeTab & LogSheet**: Rejected because it introduced a third client UI mode that silently contradicted PlanTab (`8.5` vs. `7.5`).
- **Client-only deload math (no server `deloadMath.ts`)**: Rejected because `ADR-0001` and `ADR-0003` rely on the Edge Function as the authoritative gateway with server-side `betaEvalLog` telemetry and immediate server-side fixes without iOS App Store lag.

---

## 4. Consequences

- **One Universal Log Classification**: `log.isDeload === true` eliminates `isInExcludeRanges`, `prefillExcludeRanges`, `>` vs. `>=` drift, and mixed same-day sessions across every surface with zero dual-path fallback.
- **Zero Client/Edge Formula Drift**: Client and Edge import the exact same zero-dependency `supabase/functions/_shared/deloadMath.ts`.
- **Two Clean Client Modes**: Normal vs. Active Deload (`DeloadOverlay`), with `PostDeloadReentry` handled cleanly in progression & AI Coach.
- **Deployment Reminder**: Changes to `supabase/functions/_shared/deloadMath.ts` or `supabase/functions/ai-coach/*` require `supabase functions deploy ai-coach` to go live.
