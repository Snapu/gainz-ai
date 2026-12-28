# 33: DeloadRotation & DeloadOverlay Alignment on Unified Selection

**Parent:** [Deterministic Session Selection & Swappable Workouts](./TICKET-029-wayfinder-session-selection-and-swappable-workouts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** [Deterministic Session Completion, Attribution & Identity](./TICKET-031-deterministic-completion-attribution-and-matching.md), [Sync-Race Guard, Coach Cache Invalidation & Single Source of Truth](./TICKET-032-sync-race-coach-cache-and-single-source-of-truth.md)

## Question

How do active `DeloadPhase` lifecycles (`DeloadRotation`, `DeloadOverlay`, `planViewMode: "deload" | "base"`, and `PostDeloadReentry`) plug cleanly into the new unified session attribution, staleness, and selection model without divergent code paths?

Specifically, resolve:

1. **Unified deload completion & rotation:** How does `evaluateActiveDeloadCompletedSessions` adopt the new deterministic attribution/completion rules (including wrap-around when all sessions are completed during a deload) while keeping pre-deload base `completedSessions` strictly untouched?
2. **Swapping during an active deload:** When an athlete swaps today's session during a deload (or toggles `planViewMode` on `PlanTab`), how does `DeloadOverlay` project the swapped session cleanly across `HomeTab`, `PlanTab`, and Coach `[NEXT_SESSION]` (`DELOAD_TARGET`) without double-discounting?
3. **Deload transitions (start / complete / cancel):** What happens to an active daily session swap or off-plan selection when the athlete starts, completes (`>= 72h`, restarting Week 1), or cancels (`< 72h`, restoring pre-deload progress) a `DeloadPhase`?

## Resolution

**Decision (single unified `SessionCompletion` engine for normal & deload training — deleting the duplicate deload replay loop):**

1. **Unified completion via `deloadCompletions` (deleting `evaluateActiveDeloadCompletedSessions` replay):**
   - Active `DeloadPhase` uses the **exact same** `SessionCompletion` evaluation rules as normal training (live on the current `TrainingDay` against only the active session's deload-projected or deload-Coach exercise list, pinned during the `TrainingDay`, advancing at `>= 50%` on the next `TrainingDay`).
   - Deload completions are persisted in a separate `deloadCompletions` list scoped to `deloadPhase.startedAt` in `localStorage` so pre-deload `baseCompletions` remains strictly untouched.
   - Effective completion during an active deload is `baseCompletions ∪ deloadCompletions`; once all sessions are completed, rotation wraps cleanly back to `W1-S1` (clearing the wrapped cycle state without mutating `baseCompletions`).
   - When the deload ends or a new deload starts (`startedAt` changes), `deloadCompletions` is automatically discarded.
   - Delete the duplicate deload replay loop (`evaluateActiveDeloadCompletedSessions` historical clustering/matching & `resolveActiveDeloadTodayBaseSession`).
2. **Unified `DeloadOverlay` across regular and swapped sessions:**
   - During an active deload, `DeloadOverlay` projects whichever session is active (regular or swapped) identically across `HomeTab`, `PlanTab` (`planViewMode === "deload"`), and Coach DTO (`[NEXT_SESSION]` with `DELOAD_TARGET`).
   - Zero double-discounting: if a valid deload-era Coach `recommendedWorkout` exists for the active/swapped session (`workoutContext` matches AND `deloadContext.isTimestampInActiveDeload`), display it directly; otherwise project the base session through `DeloadOverlay`.
   - `PlanTab`'s `planViewMode: "base"` remains a pure read-only preview of the untouched base plan and `baseCompletions`.
3. **Deload transition rules for `dailySelection` (swap / off-plan):**
   - **Start deload:** Preserve an existing same-`TrainingDay` `dailySelection` so tapping "Start Deload" overlays the exact workout already on screen without unexpectedly jumping sessions.
   - **Complete deload (`>= 72h`):** `restartCycle(endsAt)` clears `baseCompletions`, `deloadCompletions`, and `dailySelection` so fresh Week 1 (`W1-S1`) starts clean.
   - **Cancel deload (`< 72h`):** Discard `deloadCompletions` and clear `dailySelection` so the pre-deload `baseCompletions` and original `UP NEXT` restore cleanly.

**Glossary updated:** Updated `DeloadRotation` in `GLOSSARY.md`.
