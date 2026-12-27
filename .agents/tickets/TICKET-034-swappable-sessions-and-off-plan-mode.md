# 34: Swappable Sessions & Off-Plan Mode (Domain, Coach Contract & UX)

**Parent:** [Deterministic Session Selection & Swappable Workouts](./TICKET-029-wayfinder-session-selection-and-swappable-workouts.md)  
**Labels:** `wayfinder:grilling`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** [Deterministic Session Completion, Attribution & Identity](./TICKET-031-deterministic-completion-attribution-and-matching.md), [Sync-Race Guard, Coach Cache Invalidation & Single Source of Truth](./TICKET-032-sync-race-coach-cache-and-single-source-of-truth.md), [DeloadRotation & DeloadOverlay Alignment on Unified Selection](./TICKET-033-deload-rotation-and-overlay-alignment.md)

## Question

On top of the hardened single source of truth, how should **Swappable Sessions** and **Off-Plan / Free Training** be modeled across Domain, Persistence, AI Coach, and Gym-Floor UI?

Specifically, resolve:

1. **Ubiquitous Language & Domain Model (`GLOSSARY.md`):** What canonical domain concept represents the athlete's active choice for today (e.g., `DailySessionOverride` / `ActiveSessionSelection` supporting `planned(sessionId)` vs. `off_plan`), what invariants govern it, and when does it automatically expire (end of calendar day, upon completion, upon plan change/restart)?
2. **Selectable targets:** Can the athlete pick only **uncompleted** sessions in the active `TrainingPlan` + **Off-Plan / Free Training**, or should repeating an already-`DONE` session also be allowed?
3. **Mid-workout swap rules:** What happens if the athlete tries to swap sessions (or switch to Off-Plan) _after_ already logging 1+ sets today? (e.g., allowed with clear behavior for already-logged sets, or guarded/confirmed?)
4. **AI Coach interaction on swap:**
   - When the athlete swaps from Session A to Session B, should `HomeTab` switch **immediately** (0ms, zero AI tokens) to Session B's targets from `TrainingPlan` (invalidating any earlier Session A Coach card), or automatically trigger an AI Coach request for Session B?
   - When the athlete later opens `CoachTab` or asks a question while swapped (or in Off-Plan mode), how is that active choice communicated in the Coach DTO & prompt (`[NEXT_SESSION]` / `# session`) so the Coach never argues or reverts back to Session A?
5. **Gym-floor entry points (`HomeTab` & `PlanTab`):** Where and how does the athlete trigger a swap or Off-Plan day (e.g., tappable active session pill/header on `HomeTab` opening a picker sheet + direct "Train today" action on session cards in `PlanTab`), and how is a swapped state visually signaled without clutter?

## Resolution

**Decision (`DailySessionSelection` domain model, 0 ms local swap, Coach prompt contract, and Gym-Floor UX):**

1. **Canonical Domain Model (`DailySessionSelection`) & automatic expiry:**
   - Persisted in `localStorage` alongside the plan as a discriminated union:
     - `{ kind: "planned", sessionId, trainingDay, planCreatedAt, selectedAt }`
     - `{ kind: "off_plan", trainingDay, planCreatedAt, selectedAt }`
   - Valid strictly when `trainingDay === currentTrainingDay`, `planCreatedAt === plan.createdAt`, and (for `planned`) `sessionId` exists in `plan.sessions` — automatically expiring at `04:00` on the next `TrainingDay` or upon plan change/restart/deload complete/cancel with zero timers.
   - In `off_plan` mode, `HomeTab` renders a clean **Free Training** view (showing today's free sets, _Log Exercise_ action, and 1-tap _Back to plan_; if the athlete chats with Coach and receives an ad-hoc `recommendedWorkout` tagged `sessionId: "off_plan"`, `HomeTab` renders that workout). Zero planned sessions are marked `DONE` while in `off_plan`.
2. **Selectable targets:**
   - Open (uncompleted) sessions (with the default sequential `UP NEXT` clearly marked) and **Off-Plan / Free Training** are directly selectable.
   - Already-`DONE` sessions appear dimmed separately with an optional **Reopen** action (using the manual `SessionCompletion` toggle from [Deterministic Session Completion, Attribution & Identity](./TICKET-031-deterministic-completion-attribution-and-matching.md)), avoiding ambiguous double-done states.
3. **Mid-workout swap & two-a-day behavior:**
   - Swapping is always frictionless (no blocking confirmation modal); logged sets remain untouched in `trainingLogs`.
   - Swapping before completion (e.g. forgot to swap before logging Pull) immediately re-evaluates today's `TrainingDay` logs against the newly selected session.
   - Swapping after completing Session A today keeps Session A's `SessionCompletion` record intact (`DONE`) and starts Session B cleanly as a second workout on the same `TrainingDay`.
4. **AI Coach interaction (0 ms instant local swap + explicit prompt signal):**
   - Swapping on `HomeTab` or `PlanTab` is **0 ms and triggers zero automatic AI requests** (works offline, spends no tokens/FreeAllowance). `HomeTab` immediately shows the selected session's targets from `TrainingPlan` (or `DeloadOverlay` during active deload, or an already-valid Coach card for that exact `sessionId` today).
   - When `CoachTab` is opened or the athlete chats, the Coach DTO & `# session` prompt pass `sessionSelection`:
     - `swapped` (with `[NEXT_SESSION]` on the swapped `sessionId`) so the Coach respects the athlete's choice instead of pushing the skipped session.
     - `off_plan` (with no `[NEXT_SESSION]` marker) so the Coach supports the free training day.
5. **Gym-floor entry points (`HomeTab` & `PlanTab`):**
   - **`HomeTab` sticky header:** Displays the active session label (or _Free Training_) as a tappable trigger with `ChevronDown` (plus a subtle `UiBadge` when swapped/off-plan), opening a **`UiBottomSheet`** session picker (open sessions, Off-Plan, reset to default, and completed sessions with _Reopen_).
   - **`PlanTab` session cards:** Open non-active session cards gain a compact **Train today** action that sets `DailySessionSelection` and navigates directly to `HomeTab`, alongside access to manual _Mark done / Reopen_.

**Glossary updated:** Added `DailySessionSelection` and updated `TrainingPhaseSnapshot` in `GLOSSARY.md`.
