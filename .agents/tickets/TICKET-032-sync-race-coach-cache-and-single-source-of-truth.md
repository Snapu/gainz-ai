# 32: Sync-Race Guard, Coach Cache Invalidation & Single Source of Truth

**Parent:** [Deterministic Session Selection & Swappable Workouts](./TICKET-029-wayfinder-session-selection-and-swappable-workouts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** [Plan Lifecycle & Expiration Rules Without Silent Reset](./TICKET-030-plan-lifecycle-and-expiration-without-silent-reset.md), [Deterministic Session Completion, Attribution & Identity](./TICKET-031-deterministic-completion-attribution-and-matching.md)

## Question

How do we enforce `TrainingPhaseSnapshot` as the strict Single Source of Truth across `HomeTab`, `PlanTab`, and the AI Coach (`requestCoachingAdvice` DTO + Edge Function `prompt.ts` / `postProcess.ts` + `coachChatStore`) so cached Coach workouts and async log syncs can never show the wrong workout?

Specifically, resolve:

1. **Startup Sheets sync race:** When cached local logs exist (`logs.length > 0`) while remote Google Sheets logs are still loading/refreshing, should `ensureSessionAdvice()` wait for the initial sync (with an offline/timeout fallback), AND should `syncCompletedSessionsFromLogs()` automatically invalidate/prune stale Coach workouts whenever `completedSessions` or the active target session changes?
2. **Explicit Coach recommendation binding (killing heuristic staleness):** Instead of guessing via `isWorkoutFromCompletedSession` (which fails whenever W1 and W2 share ≥ 50% exercises), should persisted Coach `recommendedWorkout` messages be explicitly tagged with `{ planCreatedAt, targetSessionKey / sessionId, mode }` so staleness detection is 100% deterministic — including for user-initiated chat turns?
3. **Midnight / late-night workout boundary:** How should `iterateTodayCoachWorkouts` and `currentSessionId` match Coach messages across midnight (e.g., workout started at 23:30, Coach message at 00:10) so the active session's Coach workout is never dropped by an `isoDateString` mismatch?
4. **AI Coach DTO (`[NEXT_SESSION]`) & Rest-Day override:**
   - Should the Coach DTO pass `phaseSnapshot.todayTargetSession` (instead of `nextSession`) as `[NEXT_SESSION]` during an active workout so mid-workout questions stay anchored to the ongoing session?
   - How should a Coach-prescribed rest day (`recommendedWorkout: []`) behave when the athlete later decides to train or selects a session?
   - How should `applyTrainingPlanIfPresent` handle in-place plan edits vs. full resets when today already has logged sets before a new plan is generated?

## Resolution

**Decision (explicit `workoutContext` binding + `TrainingDay` chat unification + sync-gated Coach briefing):**

1. **Explicit `workoutContext` metadata on `CoachingMessage` (deleting all heuristic staleness/pruning code):**
   - When saving a Coach message carrying `recommendedWorkout` (including `[]` for rest day), stamp lightweight metadata directly onto `CoachingMessage`: `workoutContext?: { trainingDay: string; planCreatedAt?: string; sessionId?: string | "off_plan" }` (optional for legacy messages).
   - `TrainingPhaseSnapshot` accepts a Coach workout card for `HomeTab` deterministically iff `trainingDay === currentTrainingDay`, `planCreatedAt === plan.createdAt`, `sessionId === activeSessionId` (or `"off_plan"`), and `deloadContext.getTimestampStaleReason(msg.timestamp) === null`.
   - **Delete completely:** `TrainingPlan.isWorkoutFromCompletedSession`, `isStaleAutomatedWorkout`, `findStaleTodayMessageIds`, and `pruneStaleTodayCoachMessages`. Old/swapped Coach cards remain readable in chat history without ever hijacking `HomeTab` — covering both identical W1/W2 sessions and user-initiated chat turns.
2. **Unified `TrainingDay` (`04:00` local cutoff) for chat & Coach card lookup:**
   - Both `coachChatStore.currentSessionId` and `TrainingPhaseSnapshot` Coach-card matching use `trainingDayIso(now)` (from [Plan Lifecycle & Expiration Rules Without Silent Reset](./TICKET-030-plan-lifecycle-and-expiration-without-silent-reset.md)), eliminating the midnight `break` bug for workouts spanning `23:30 → 00:10`.
3. **Startup Sheets sync guard:**
   - `ensureSessionAdvice()` always defers while `exerciseLogsStore.isLoading || exerciseLogsStore.isRefreshing || deloadStore.isLoading` is true (removing the `&& logs.length === 0` carve-out) and triggers via `flushPendingSessionAdvice()` once sync finishes, while `HomeTab` continues rendering local plan exercises immediately.
   - Automatic briefing deduplication checks whether a valid `workoutContext`-matching Coach message already exists for the active session rather than generic `hasTodayCoachMessage`.
4. **Strict Single Source of Truth across DTO, Rest Day, and same-day plan resets:**
   - `requestCoachingAdvice` always sends `phaseSnapshot`'s single active session as `[NEXT_SESSION]` (never an ahead-of-workout `nextSession`).
   - An explicit athlete session choice (swap or "Train anyway") immediately overrides any earlier Coach rest-day (`recommendedWorkout: []`) recommendation.
   - `TrainingPhaseSnapshot` filters `todaysLogs` for plan progress and `HomeTab` strictly by `loggedAt >= plan.createdAt`, preventing sets logged earlier on the same `TrainingDay` from bleeding into a freshly generated plan.

**Glossary updated:** Sharpened `TrainingPhaseSnapshot` in `GLOSSARY.md`.
