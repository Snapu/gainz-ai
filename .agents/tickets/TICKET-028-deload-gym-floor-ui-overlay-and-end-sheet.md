# 28: Gym-Floor Deload Overlay, 1-Tap Controls & End/Transition UX

**Parent:** Deload Lifecycle & Fatigue Detection Overhaul  
**Labels:** `ready-for-agent`, `tracer-bullet`, `presentation`, `ui`  
**Blocked by:** TICKET-026, TICKET-027  
**Status:** done

**What to build:** Deliver the athlete-facing gym-floor deload experience across `InsightsTab.vue`, `HomeTab.vue`, and `PlanTab.vue` via view-model composables: timestamp-gated non-destructive active deload overlay, 1-tap offline start and "+1 week" snooze, manual trigger, unambiguous "End Deload" action sheet, and post-deload mesocycle transition card.

## Acceptance Criteria

- [x] `useHomeWorkoutViewModel` & `usePlanTabViewModel` apply the domain `projectDeloadWorkout` overlay (`-40–50%` sets [min 2, or 1 if `1–2` planned], `-10%` quantized load, `targetRpe = 6.5`) non-destructively via presentation facades with timestamp gating to prevent double-discounting & restore bugs: apply overlay ONLY to `planDerivedWorkout` (and `PlanTab`, leaving `copyPlan()` exporting the un-overlaid `TrainingPlan`) or a `todaysCoachWorkout` timestamped strictly before `phase.startedAt` (never overlay Coach workouts generated _during_ active deload); once `completed`/`canceled`, ignore any `todaysCoachWorkout` generated inside that deload window (`startedAt <= msg.timestamp <= endedOrCanceledAt`) so original targets restore immediately.
- [x] The overlay wraps `activeWorkout` _before_ `allWorkoutGroups`, `completedExercises`, `isWorkoutComplete`, and `handleLogExercise` / `resolvePrefillMetrics` so stepper counts and Set-1 prefills stay synced even when toggled mid-workout; active deload status sits cleanly on `InsightsTab`, `PlanTab`, and as a slim bar on `HomeTab` **outside** `stickyHeaderRef`, with updated rest-day copy clarifying that both reduced-volume sessions and full rest days count.
- [x] All `deloadStore` mutations (`startDeload`, `completeDeloadEarly`, `extendDeload`, `cancelDeload`, `snoozeDeloadCheckIn`) are wrapped behind view-model methods (no direct `deloadStore.*` calls in templates); `InsightsTab.vue` + dismissible `HomeTab.vue` card render distinct Reactive Fatigue Alert and Proactive `DeloadCheckIn` states with offline-capable 1-tap `Start Deload` (zero AI calls) and `Feel great (+1 week)` snooze (suppressing both UI & Coach DTO), plus an anytime manual `Start Deload` trigger inside the `InsightsTab` Readiness card.
- [x] Active deload banners expose a single `End Deload` button opening an unambiguous confirmation sheet where `Extend +3 days` (capped at 14d total) works on **any** active day and destructive discard never uses bare `Cancel`:
  - Days 1–3 (`< 72h`): `Cancel deload` (destructive — discards deload, preserves streak), `Extend +3 days`, and `Keep deloading` (dismiss).
  - Day 4+ (`>= 72h`): `Complete deload now` (primary — marks `completed`, resets streak), `Extend +3 days`, optional secondary `Discard deload`, and `Keep deloading` (dismiss).
- [x] For 7 days after a `completed` deload (dismissible once acted on), a Post-Deload Transition card offers `Continue current plan (fresh Week 1)` (calls `restartCycle` + clears completed sessions with zero AI calls) vs. `Build new mesocycle with Coach` (handles `isCoachLocked` cleanly via `PlanTab` upgrade flow).
- [x] All new copy uses DE/EN i18n keys, follows Design Tokens (`rounded-xl`, `active:scale-95`, semantic status surfaces, `UiBadge`), and passes view-model, component, `vue-tsc`, and `architecture.boundaries.test.ts` checks.
