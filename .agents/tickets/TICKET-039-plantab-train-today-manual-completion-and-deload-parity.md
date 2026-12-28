# 39: PlanTab 1-Tap Train Today, Manual Mark Done / Reopen & Deload Read-Only Parity

**Parent:** [Deterministic Session Selection, Completion Attribution & Swappable Workouts](./TICKET-035-spec-deterministic-session-selection-and-swappable-workouts.md)  
**Labels:** `ready-for-agent`, `tracer-bullet`, `presentation`, `ui`  
**Blocked by:** [36: Deterministic Plan Core, TrainingDay, Explicit SessionCompletion & Zod Storage](./TICKET-036-deterministic-plan-core-training-day-and-session-completion.md)  
**Status:** done

**What to build:** Synchronize `PlanTab` with the unified `TrainingPhaseSnapshot` active/swapped state and add clean card-footer controls for 1-tap **Train today** (0 ms swap + navigate to `HomeTab`) and manual **Mark done / Reopen** escape hatches while keeping `PlanTab`'s deload `base` preview strictly read-only.

## Acceptance Criteria

- [x] `PlanTab` synchronizes its active session highlighting and auto-scroll directly with `TrainingPhaseSnapshot`, visually distinguishing an actively swapped session (`TODAY` / `ACTIVE`) from the skipped sequential session without duplicating `UP NEXT` badges or jumping prematurely mid-workout.
- [x] Session cards render actions inside a clean dedicated footer bar (never crowding the card header):
  - Open non-active cards show a compact 1-tap **Train today** action (sets `DailySessionSelection` in 0 ms with zero AI calls and navigates directly to `HomeTab`) alongside a subtle **Mark done** action.
  - The already-active card hides the redundant **Train today** button and shows only a subtle **Mark done** action.
  - Completed (`DONE`) cards show only a subtle **Reopen** action.
- [x] Manual **Mark done** advances `UP NEXT` immediately (and clears any matching `planned` `DailySessionSelection` without triggering same-day automatic plan regeneration); **Reopen** immediately restores the session to open status.
- [x] When `isDeloadActive && planViewMode === "base"`, **Train today** and **Mark done / Reopen** footer actions are strictly hidden/disabled so the pre-deload base plan preview remains completely read-only.
- [x] All mutations flow strictly through `usePlanTabViewModel` (no direct store calls in `PlanTab`), all copy is localized in DE and EN following Gainz AI Design Tokens (`rounded-xl`, `active:scale-95`, `UiBadge`, hairline footer border), and `usePlanTabViewModel`, `PlanTab`, `vue-tsc`, and architecture boundary tests pass cleanly.
