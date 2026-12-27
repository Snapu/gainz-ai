# 29: Deterministic Session Selection & Swappable Workouts

**Labels:** `wayfinder:map`  
**Status:** closed  
**Assignee:** _(unassigned)_

## Destination

A complete, decision-complete specification across all 4 DDD layers (`domain`, `application`, `infrastructure`, `presentation`) and the Supabase `ai-coach` Edge Function that:

1. Eliminates every bug and edge-case failure in the workout session selection & completion chain (missed days, off-plan workouts, mid-workout hijacks, 45-minute splits, sync races, stale Coach caches, deload alignment).
2. Adds non-destructive **Swappable Sessions** (pull forward another planned session for today) plus an **Off-Plan / Free Training** mode on top of the hardened single source of truth (`TrainingPhaseSnapshot`).

## Notes

- **Bounded Contexts:** Primary ownership in `aiCoach` (`TrainingPlan`, `TrainingPhaseSnapshot`, `evaluateCompletedSessions`, `aiOrchestratorStore`, `coachChatStore`, `trainingPlanStore`, `requestCoachingAdvice`, `supabase/functions/ai-coach`), coordinating with `deload` (`DeloadPhaseContext`, `DeloadRotation`, `DeloadOverlay`) and `trainingLogs` (`WorkoutSession`).
- **Skills to consult in every session:** `grilling`, `domain-modeling`, `codebase-design` (plus `prototype` if UI/UX flow needs concrete validation).
- **Standing Preferences (locked during charting):**
  - **Planning only** during wayfinding; produce decisions & spec first, no implementation edits until the map is resolved and handed off to `/to-spec` → `/to-tickets`.
  - **Progress-driven sequence:** Missed days or breaks never silently wipe completed sessions in an active `TrainingPlan` (no silent 14-day calendar rollover).
  - **Off-plan protection:** Arbitrary / off-plan workouts count fully in `trainingLogs` & `trainingInsights` (volume landmarks, ACWR, fatigue, e1RM) but must never secretly mark a `PlannedSession` as `DONE` via broad muscle-volume heuristics.
  - **Non-destructive swap:** Swapping today's session pulls another planned session forward; completing it marks that session `DONE`, and the skipped session remains open and becomes `UP NEXT` next time.
  - **Single Source of Truth:** `HomeTab`, `PlanTab` (`UP NEXT`), and AI Coach (`[NEXT_SESSION]` + active `recommendedWorkout`) must always agree on the exact same active session from `TrainingPhaseSnapshot`, with zero premature jumping mid-workout.
  - **Local persistence:** Plan progress, attribution, and swap state remain in `localStorage` (while fixing the startup sync race with Google Sheets `exerciseLogs`).
  - **Unified Deload support:** Active `DeloadPhase` (`DeloadRotation` / `DeloadOverlay`) uses the exact same selection and swap model.
- **Verified Bugs Baseline (from codebase audit):**
  1. Silent Day-14 cycle reset in `TrainingPlan.isInCurrentCycle` before Day-21 `isExpired`.
  2. Mid-workout hijack in `TrainingPlan.getTodayTargetSession` when an earlier completed week (e.g. Week 1 with fewer sets/exercises) matches today's partial Week 2 logs.
  3. Three-way divergence mid-workout: at 50% completion, `PlanTab` and AI Coach DTO (`phaseSnapshot.nextSession`) advance to the next session while `HomeTab` holds `todayTargetSession`; plus same-day auto-regeneration 45 min after finishing the final plan session.
  4. False-positive completion via `isSessionSatisfiedByMuscleVolume` (and empty-session `true`) on off-plan workouts, and wrong-session attribution when two sessions share muscle groups.
  5. Startup sync race (`ensureSessionAdvice` firing before Sheets logs arrive when local cache is non-empty), `isWorkoutFromCompletedSession` failing on identical W1/W2 exercise lists, midnight `break` bug in `iterateTodayCoachWorkouts`, > 45-min pause splitting a session into two sub-50% clusters, and `isStructuralReplacementFor` wiping progress on minor AI `dayOfWeek` drift.

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [Plan Lifecycle & Expiration Rules Without Silent Reset](./TICKET-030-plan-lifecycle-and-expiration-without-silent-reset.md): Purely progress-driven `TrainingPlan` — remove `isExpired` and calendar pause-clock math, check cycle membership via `loggedAt >= createdAt`, derive `currentWeekNumber` from active session, gate post-completion transition to next `TrainingDay` (04:00 local cutoff + 4 h cooldown), and replace silent `sessions[0]` wrap-around with an explicit Cycle-Complete state (`restartCycle()`).
- [Deterministic Session Completion, Attribution & Identity](./TICKET-031-deterministic-completion-attribution-and-matching.md): Stable `W{week}-S{n}` session identity (decoupled from `dayOfWeek`), persisted `SessionCompletion` records evaluated live only for today's active session on the current `TrainingDay` (against Coach-adapted or base exercises), deleting muscle-volume heuristics/historical replay/`completedReversed`, pinning the active session across all 3 surfaces during the current `TrainingDay` (`>= 50%` advances on next `TrainingDay`), and supporting manual mark-done/undo.
- [Sync-Race Guard, Coach Cache Invalidation & Single Source of Truth](./TICKET-032-sync-race-coach-cache-and-single-source-of-truth.md): Explicit `workoutContext` (`{ trainingDay, planCreatedAt, sessionId }`) on Coach messages replacing all heuristic staleness/pruning helpers, `trainingDayIso` for `coachChatStore` & lookup (fixing midnight breaks), sync-gated `ensureSessionAdvice`, single active session in Coach DTO `[NEXT_SESSION]`, explicit rest-day override, and `loggedAt >= plan.createdAt` filtering for same-day plan resets.
- [DeloadRotation & DeloadOverlay Alignment on Unified Selection](./TICKET-033-deload-rotation-and-overlay-alignment.md): Unify active deload progression onto the same `SessionCompletion` engine via ephemeral `deloadCompletions` scoped to `deloadPhase.startedAt` (deleting duplicate deload replay), apply `DeloadOverlay` uniformly to regular & swapped sessions without double-discounting, keep same-day `dailySelection` on deload start, and clear `deloadCompletions` + `dailySelection` on deload complete or cancel.
- [Swappable Sessions & Off-Plan Mode (Domain, Coach Contract & UX)](./TICKET-034-swappable-sessions-and-off-plan-mode.md): Introduce `DailySessionSelection` (`planned(sessionId)` | `off_plan`) auto-expiring on next `TrainingDay` / plan change, frictionless mid-workout & two-a-day swaps, 0 ms local switch with zero automatic AI calls, explicit `sessionSelection` (`swapped` | `off_plan`) in Coach DTO/prompt, tappable session header + `UiBottomSheet` on `HomeTab`, and 1-tap `Train today` + manual `Mark done / Reopen` on `PlanTab`.

## Not yet specified

_(All fog cleared — ready for handoff to consolidated `/to-spec` → `/to-tickets` implementation planning, including deterministic `localStorage` upcasts for `training-plan-v1`, `training-plan-completed-v1`, and `ai-sessions-v1`.)_

## Out of scope

- **Permanent plan editing / drag-and-drop reordering in `PlanTab`:** Structural multi-week plan edits remain handled via the AI Coach chat.
- **Cross-device Google Sheets sync for `TrainingPlan`, `completedSessions`, or session swaps:** Plan state remains in `localStorage`; only the startup race against Google Sheets `exerciseLogs` is in scope.
- **Sports science calculation changes:** No changes to `ACWR`, `e1RM`, `VolumeLandmarks`, `FatigueTrigger`, or `ProgressionPrescription` math.
