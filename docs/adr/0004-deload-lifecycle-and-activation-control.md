# ADR-0004: Deload Lifecycle, Append-Only History, and Activation Boundary

- **Status**: Accepted (Planned in TICKET-026..028)
- **Date**: 2026-12-03
- **Deciders**: Product Owner, Council Review Triad (Elite Coach, Sports Science Professor, Principal AI Architect)

---

## 1. Context & Problem Statement

Consistent athletes training steadily near `MAV` or `MRV` never triggered a deload under the original `fatigueDetection.ts` model because acute EWMA load spikes rarely exceed steady-state baselines and `performanceDecline` alone scored below the threshold (`2 < 3`). At the same time, three structural defects undermined the deload lifecycle:

1. Overwriting `rows[0]` in the `DeloadPhase` spreadsheet erased previous completion timestamps whenever a later deload was canceled.
2. Coupling recovery-break detection to `events` would break cross-device determinism because `events` lives exclusively in `localStorage` with unvalidated free-text types.
3. Silent background AI activation (`startDeload: true` during automated background turns) removed athlete agency and conflicted with evidence-based autoregulation.

---

## 2. Considered Options

- **Single-Row `DeloadPhase` Overwrite vs. Append-Only Multi-Row History**: Single-row persistence cannot distinguish an erased prior deload from never having deloaded, breaking proactive active-week counting and `excludeRanges` on cancel. An append-only sheet preserves history with zero new columns and zero extra Sheets API calls (both load and save already fetch `getRows()`), remaining 100% backward-compatible with existing 1-row sheets.
- **`events` Integration vs. `ExerciseLog[]`-Derived Break Resets**: Syncing `events` into Google Sheets just for deload break tracking adds cross-context schema coupling for unvalidated labels (`"Rest Day"`, `"Sickness"`, etc.). Deriving consecutive active ISO weeks directly from synced `ExerciseLog[]` is pure, deterministic, and cross-device consistent.
- **Autonomous AI `startDeload` vs. User-Authorized Activation Boundary**: Allowing the LLM to silently start a persisted deload phase during automated background turns causes state surprises. Restricting activation to explicit user consent (1-tap UI start or explicit chat request) preserves autonomy while letting the Coach surface recommendations through UI cards and `suggestedFollowUps`.

---

## 3. Decision

1. **Append-Only Multi-Row `DeloadPhase` Persistence**:
   - `startDeload` appends a new row to the `DeloadPhase` sheet using the existing columns (`startedAt`, `endsAt`, `fatigueRiskScore`, `triggeredBy`, `canceledAt`), overwriting any legacy blank `rows[0]` written by `serialize(null)`. New phases store `startedAt + 14d` (`DELOAD_MAX_DURATION_MS`) in `endsAt` as a safety-net hard cap while targeting 7 days (`getDeloadTargetEndsAt`).
   - Instead of expiring silently after 7 days or offering an awkward mid-deload "+3d extend" button, reaching Day 7 flips the phase into a UI **Ready to Complete** state (`isDeloadReadyToComplete`) so the athlete confirms completion when recovered — or simply continues deloading up to the 14-day safety cap. `completeDeloadEarly` (`canCompleteDeloadEarly(phase, now)` requiring `elapsedMs >= 3 * 86_400_000` / `>= 72h` for physiological washout; earlier exits become `canceled`) and `cancelDeload` update the matching latest row in-place by `startedAt` (upsert-by-`startedAt` prevents duplicate rows on edits or retries).
   - `loadDeloadPhase` returns the full `DeloadPhase[]` history so `getDeloadExcludeRanges(history)` exposes only `active` and `completed` phases (never `canceled` phases) for `e1rm`, `acwr`, `volumeLandmarks`, `fatigueDetection`, and `progression`, with same-day guards preserving sets logged after `range.end`.

2. **Log-Derived Active-Week & Break Counting (No `events` Coupling)**:
   - `fatigueDetection.ts` counts consecutive active Mon–Sun ISO weeks since the last `completed` `DeloadPhase` directly from non-synthetic `ExerciseLog[]` (`>= 2` training days or `>= 10` working sets per week), walking backward from the last completed ISO week and adding `+1` only if the current in-progress ISO week already meets the threshold (preventing Monday-morning streak resets).
   - Any completed ISO week below that activity threshold naturally resets `accumulatedWeeks` on rest, vacation, or illness breaks without depending on `localStorage`-only `events`.
   - Proactive snooze (`snoozedUntil = now + 7d` stored in `localStorage`) suppresses `proactiveDeloadDue` in both UI and `CoachActionRequestDto` while preserving `accumulatedWeeks`.

3. **User-Authorized Deload Activation Boundary**:
   - The `deload` lifecycle stays strictly 3-state (`none` -> `active` -> `completed` | `canceled`), with `PostDeloadReentry` derived purely from `endsAt` for 7 days after completion.
   - `createCoachingAdviceJsonSchema()` omits `startDeload` whenever `deloadStatus === "active"` or there is no explicit athlete question, and `supabase/functions/ai-coach/postProcess.ts` enforces defense-in-depth by stripping `startDeload` whenever `deloadStatus === "active"`, `!question?.trim()`, or `extractUserQuestion(question) === null` (automated `ensureSessionAdvice` / `generateNewPlan` turns). Pre-workout explicit chat requests have `workoutPhase === "planning"`, so `postProcess.ts` **never** strips on `workoutPhase === "planning"`.
   - When fatigue or `DeloadCheckIn` warrants a deload without an explicit user request, the Coach advises it in `coachMessage` and offers a `suggestedFollowUps` chip alongside offline-capable 1-tap UI activation.

---

## 4. Consequences

- **Backward-Compatible Rollout**: Existing single-row spreadsheets work unchanged; multi-row history accumulates naturally as new deloads start.
- **No Unwanted Deloads or Siloed State**: Cross-device Sheets sync remains the single source of truth for deload history and fatigue baselines, and athletes always authorize when a deload starts.
- **Explicit Guardrail Coverage**: Schema gating plus server-side stripping in `postProcess.ts` prevent accidental LLM state mutations and record structured deload-strip guardrail overrides when triggered.
