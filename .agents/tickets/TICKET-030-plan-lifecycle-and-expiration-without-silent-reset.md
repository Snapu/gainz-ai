# 30: Plan Lifecycle & Expiration Rules Without Silent Reset

**Parent:** [Deterministic Session Selection & Swappable Workouts](./TICKET-029-wayfinder-session-selection-and-swappable-workouts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** _(none)_

## Question

Now that we are removing the silent 14-day calendar wipe in `TrainingPlan.isInCurrentCycle`, what are the exact lifecycle rules for an active `TrainingPlan`?

Specifically, resolve:

1. **Missed days & multi-week breaks:** When an athlete misses days or pauses for 1–4+ weeks, how long does the plan stay active at the next uncompleted session? Should `isExpired` still trigger automatic silent regeneration after prolonged inactivity (e.g., 21–28+ days), or should it only surface a non-destructive suggestion/banner ("Plan is older / start fresh?") while preserving progress?
2. **Completion & regeneration timing:** When the athlete completes the **final** uncompleted session of a `TrainingPlan` today, when should the plan transition / regenerate (e.g., never on the same day after the 45-minute inactivity timeout — only starting the next calendar day or via explicit CTA)? What should `HomeTab` and `PlanTab` show for the rest of the completion day?
3. **Offline / locked-coach fallback:** When a plan is fully completed (or expired) while the athlete is offline or `!billingStore.canUseCoach`, what deterministic fallback keeps the athlete training without resetting progress unexpectedly?
4. **Calendar metadata (`cycleWeeks`, `currentWeekNumber`, `dayOfWeek`):** Which calendar-derived fields are still meaningful for the AI Coach prompt and UI once progression is purely sequential, and which should be simplified or removed?

## Resolution

**Decision (radically simplified, purely progress-driven `TrainingPlan` lifecycle):**

1. **Remove calendar expiration & pause-clock math completely:**
   - Delete `isExpired`, `getEffectiveDiffDays`, and `CyclePauseRange` (`pausedRanges`) from `TrainingPlan` (no silent age-based auto-regeneration and no new staleness banner).
   - Missed days or multi-week breaks **never** wipe completed sessions or replace an active plan behind the athlete's back. The AI Coach already receives `restDays` and `created: YYYY-MM-DD` to account for breaks, and athletes can tap **New Plan** in `PlanTab` anytime.
   - Completed `DeloadPhase` (`>= 72h`) continues to restart the plan at fresh Week 1 anchored to `endsAt` via `restartCycle(endsAt)`; `< 72h` cancelation preserves prior progress.
2. **Simplify cycle membership to plan-anchor membership:**
   - Replace `isInCurrentCycle`'s modulo-`(cycleWeeks * 7)` calendar bucketing with simple anchor membership: a log belongs to the current plan cycle iff `log.loggedAt >= plan.createdAt`.
3. **Derive `currentWeekNumber` from sequence progress:**
   - Replace wall-clock `getCurrentWeekNumber(currentDate, pausedRanges)` with progress-derived `activeSession?.weekNumber ?? plan.cycleWeeks`, eliminating prompt contradictions like `cycleWeek: 2` alongside `[NEXT_SESSION] W1-Fri`.
   - Keep `cycleWeeks` (1–4) strictly as structural mesocycle length.
4. **Midnight-safe post-completion transition (`TrainingDay` + 4 h cooldown):**
   - Introduce the `TrainingDay` domain primitive (`trainingDayIso(date)` with a **04:00 local-time** day boundary so `00:00–03:59` belongs to the prior training day).
   - Completing the final session of a `TrainingPlan` **never** triggers same-day auto-regeneration (eliminating the 45-minute post-workout overwrite).
   - Transition to the next cycle becomes eligible only when `trainingDayIso(now) > trainingDayIso(completedAt) && now - completedAt >= 4h` (and no active deload, no sets logged on the new training day).
   - When eligible and online with `canUseCoach`: automatically generate the next mesocycle.
5. **Explicit Cycle-Complete state when offline or coach-locked:**
   - Remove the silent `sessions[0]` wrap-around fallback on `HomeTab` for completed non-deload plans (which conflicted with `PlanTab` and got stuck on `W1-D1`).
   - When a completed plan is eligible for transition while offline or `!canUseCoach`, surface a clear **Cycle Complete** state on `HomeTab`/`PlanTab` offering a 1-tap offline/free **Restart Cycle (Week 1)** (`restartCycle()`) and (when available) **Generate New Plan**.

**Glossary updated:** Added `TrainingDay` and updated `TrainingPlan` invariants in `GLOSSARY.md`.
