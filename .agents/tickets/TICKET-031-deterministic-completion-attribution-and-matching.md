# 31: Deterministic Session Completion, Attribution & Identity

**Parent:** [Deterministic Session Selection & Swappable Workouts](./TICKET-029-wayfinder-session-selection-and-swappable-workouts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** _(none)_

## Question

How should Gainz AI deterministically identify each `PlannedSession`, attribute today's logged sets to the right session, and decide when a session is `DONE` — eliminating every heuristic failure found in the audit?

Specifically, resolve:

1. **Stable session identity:** Should `PlannedSession` carry an explicit stable `sessionId` (or ordinal index) instead of relying solely on `W{week}-D{dayOfWeek}`, so minor AI plan edits that drift `dayOfWeek` no longer trigger `isStructuralReplacementFor` and wipe `completedSessions`?
2. **Attribution model (explicit persisted record vs. pure log replay):** Should session completion move from purely stateless `findSatisfiedSession` replay to **persisted per-session attribution/completion records** (recording which planned session was active/completed on a given date, while still handling deleted/edited logs), and how does that interact with legitimate Coach or athlete exercise substitutions?
3. **Eliminating false-positive off-plan completion & W1/W2 collisions:**
   - What exact rule replaces `isSessionSatisfiedByMuscleVolume` so an off-plan workout never silently marks a `PlannedSession` as `DONE`, while a planned session where the Coach swapped 1–2 exercises still completes reliably?
   - How do we eliminate Bug #2 (Week 1 completed session hijacking `getTodayTargetSession` mid-workout during Week 2)?
4. **Mid-workout stability & completion boundary:**
   - When does a session become `DONE` without making `PlanTab` (`UP NEXT`) or AI Coach (`[NEXT_SESSION]`) jump forward at 50% mid-workout?
   - How should > 45-minute mid-workout interruptions / split sessions on the same calendar day (and two distinct workouts on the same day) be grouped and evaluated?
   - Should athletes also be able to manually mark/unmark a session as `DONE` (or finish early)?

## Resolution

**Decision (explicit persisted `SessionCompletion` records + stable `W{week}-S{n}` identity — zero historical log-replay heuristics):**

1. **Stable weekday-independent session identity (`W{week}-S{n}`):**
   - Every `PlannedSession` is identified by its deterministic sequential week-slot ID `W{weekNumber}-S{ordinalInWeek}` (e.g., `W1-S1`, `W1-S2`, `W2-S1`).
   - `dayOfWeek` no longer drives identity, matching, or `isStructuralReplacementFor` (preventing minor AI weekday drift during in-place plan edits from wiping progress). Existing `localStorage` plans and `W{w}-D{d}` keys upcast deterministically to `W{w}-S{n}`.
2. **Explicit persisted `SessionCompletion` records (replacing stateless log replay):**
   - Persist completed sessions in `localStorage` as structured records: `{ sessionId, completedTrainingDay, completedAt, source: "auto" | "manual" }`.
   - **Live evaluation happens ONLY for the current `TrainingDay` and ONLY against the currently active session's exercise list** (using today's active Coach-adapted `recommendedWorkout` for that session if present, otherwise the base `PlannedSession.exercises` — so legitimate Coach exercise swaps match 100% accurately without muscle heuristics).
   - **Delete completely:** `isSessionSatisfiedByMuscleVolume`, historical multi-day `clusterLogsIntoSessions` / `findSatisfiedSession` replay in plan progress, and the `completedReversed` scan in `getTodayTargetSession` (structurally eliminating Bugs #2 and #4, plus empty-session `true` bugs).
   - Past `TrainingDay` completion records are immutable (never re-guessed on future renders/syncs). Within the current `TrainingDay`, an `"auto"` record updates live if the athlete deletes/edits sets.
3. **`TrainingDay` grouping, mid-workout stability & 50% completion threshold:**
   - Plan progress and `HomeTab` logged-set progress group all non-deload logs of the current `TrainingDay` (04:00 cutoff, `loggedAt >= plan.createdAt`) together — eliminating the 45-minute pause split bug (`WorkoutSession` remains solely for elapsed timer & Coach `mid-workout`/`post-workout` tone).
   - **During the current `TrainingDay`:** The active session remains strictly pinned across all 3 surfaces (`HomeTab`, `PlanTab`, and AI Coach `[NEXT_SESSION]`), even once `>= 50%` of exercises are logged — eliminating premature mid-workout jumps.
   - **On the next `TrainingDay`:** If `>= 50%` of the active session's exercises (with non-empty exercise list, each reaching `targetSets`) were completed on that `TrainingDay`, the session is finalized as `DONE` and `UP NEXT` advances. Below `50%`, the session stays open.
4. **Strict active-session-only evaluation (no secret cross-session completion):**
   - Unplanned / off-plan workouts never secretly complete any other `PlannedSession`.
   - If the athlete forgot to swap before logging another planned session's exercises, swapping to that session retroactively on the same `TrainingDay` immediately attributes today's logged sets to it.
5. **Manual completion escape hatch (`source: "manual"`):**
   - The domain model supports explicitly marking any session `DONE` or undoing completion (covering dead-phone gym days, intentional early finishes `< 50%`, or second-device workouts without reintroducing fragile replay heuristics).

**Glossary updated:** Added `SessionCompletion` and updated `TrainingPlan` invariants in `GLOSSARY.md`.
