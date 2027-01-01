# Gainz AI – Domain Glossary & Ubiquitous Language

This glossary establishes the **Ubiquitous Language** for Gainz AI across all Bounded Contexts. All agents, specifications, tests, and code implementations must adhere to these definitions and naming conventions.

---

## 1. Bounded Contexts (`src/modules/`)

| Bounded Context        | Responsibility                                                                                                              | Key Domain Aggregates & Types                                                                                                                                                                                                                                                          |
| :--------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`aiCoach`**          | AI-driven mesocycle planning, workout generation, exercise classification, and coaching advice.                             | `TrainingPlan`, `PlannedSession`, `PlannedExercise`, `PlannedWeeklyVolume`, `SessionCompletion`, `DailySessionSelection`, `CoachingAdvice`, `CoachingMode`, `CycleAudit`, `PlanAudit`, `PlanProposal`, `DeloadProposal`, `DeloadRotation`, `TrainingPhaseSnapshot`, `PrescriptionMode` |
| **`trainingInsights`** | Exercise science calculations: fatigue detection, ACWR, e1RM, volume landmarks, rest intervals.                             | `SystemicPhase`, `VolumeLandmarks`, `ACWR`, `ExerciseE1RM`, `FatigueInsight`, `DeloadCheckIn`, `ExerciseMetadata`, `ProgressionPrescription`, `ExerciseAdherence`, `DeloadOverlay`                                                                                                     |
| **`trainingLogs`**     | Workout recording, set logging (weight, reps, RIR), and exercise history.                                                   | `ExerciseLog`, `WorkoutSession`, `LoggedSet`                                                                                                                                                                                                                                           |
| **`trainingSummary`**  | Aggregated session stats, weekly training tonnage, and volume rollups.                                                      | `TrainingSummary`, `WeeklySummary`                                                                                                                                                                                                                                                     |
| **`deload`**           | Fatigue-driven deload lifecycles, volume reduction recommendations, and append-only deload history.                         | `DeloadPhase`, `DeloadStatus`, `DeloadPhaseContext`                                                                                                                                                                                                                                    |
| **`events`**           | Real-world life and health events affecting training (sickness, travel, injury).                                            | `HealthEvent`, `ScheduleEvent`                                                                                                                                                                                                                                                         |
| **`profile`**          | Athlete biometrics, lifting experience, equipment access, muscle priorities, and preferences.                               | `AthleteProfile`, `EquipmentAccess`, `MusclePriority`, `PhysiologicalMetric`                                                                                                                                                                                                           |
| **`sharedKernel`**     | Cross-domain domain primitives, muscle group definitions, fatigue triggers, date/time utils, and athlete progression ranks. | `MuscleGroup`, `MusclePriority`, `FatigueTriggerId`, `DateIsoString`, `TrainingDay`, `UserProgress`, `RankTier`, `RankBracket`, `RankAvatar`, `AvatarPreference`                                                                                                                       |
| **`platform`**         | Technical infrastructure adapters: Google Sheets sync, LocalStorage, rest timer, network status.                            | `SheetsClient`, `OfflineQueue`, `RestTimer`                                                                                                                                                                                                                                            |
| **`auth`**             | Google OAuth authentication, session tokens, and identity state.                                                            | `AuthSession`, `UserIdentity`                                                                                                                                                                                                                                                          |
| **`billing`**          | Athlete access entitlements, recurring subscriptions, tester invite grants, and AI cost metrics.                            | `Entitlement`, `FreeAllowance`, `Subscription`, `InviteGrant`, `TokenUsage`                                                                                                                                                                                                            |
| **`migration`**        | Schema upcasters and historical data migrations.                                                                            | `SchemaMigration`                                                                                                                                                                                                                                                                      |

---

## 2. Sports Science & Training Primitives

### `TrainingPlan`

- **Definition**: The central Aggregate Root in `aiCoach`. Represents a structured training cycle (1 to 4 microcycle weeks, `cycleWeeks`) of ordered sessions (`PlannedSession[]`).
- **Invariants**:
  - `cycleWeeks` is constrained between 1 and 4 weeks.
  - Each `PlannedSession` is identified by a deterministic weekday-independent week-slot ID (`W{week}-S{n}`), decoupled from calendar days of the week.
  - Next session determination and cycle completion are methods on the aggregate, never recomputed in UI layers.
  - **Base-plan immutability**: A stored `TrainingPlan` always stores regular non-deloaded working targets (full sets, working loads, normal working `RPE`), even when generated or updated during an active `DeloadPhase`. Active deload adjustments are projected transiently via `DeloadOverlay`.
  - **Progress-driven sequential lifecycle**: Plan progress is strictly sequential and anchored at `createdAt` — logs belong to the current cycle if logged on or after `createdAt`, with no silent calendar rollover or age-based auto-expiration. The current cycle week derives from the active or next planned session rather than elapsed wall-clock days. Completing the final session holds the completed state for the rest of the `TrainingDay` and transitions to the next cycle only on a subsequent `TrainingDay` after a 4-hour cooldown (auto-regenerating when online and entitled, or offering an explicit Cycle-Complete restart offline/when locked), while manual final completion transitions immediately. Upon completed deload end (`>= 72h`), the plan restarts at fresh Week 1 anchored to `endsAt`; `< 72h` cancelation preserves prior cycle progress.

### `SessionCompletion`

- **Definition**: An explicit persisted record attributing completion of a specific `PlannedSession` (`sessionId`) to a `TrainingDay` (with timestamp and `"auto"` or `"manual"` source). Automatic completion evaluates only the currently active session's exercise list on the current `TrainingDay` using the capped planned working-set ratio (at least 50% of planned working sets across its resistance exercises, excluding pure cardio/mobility finishers when resistance exercises exist), keeps that session pinned across all surfaces during the current `TrainingDay`, and advances `UP NEXT` on the subsequent `TrainingDay`; manual completion advances `UP NEXT` immediately.
- _Avoid_: completed session key set, historical log replay, muscle-volume heuristic.

### `DailySessionSelection`

- **Definition**: An athlete's explicit session choice for the current `TrainingDay` — either pulling forward a specific open `PlannedSession` (`planned(sessionId)`) or training freely outside the plan (`off_plan`) — scoped to the active `TrainingPlan` and automatically expiring on the next `TrainingDay` or upon plan change, restart, or deload completion/cancelation. In `off_plan` mode, logged sets still contribute 100% of physiological load to `VolumeLandmarks`, `ACWR`, `e1RM`, and `FatigueTrigger` (unless logged under an active `DeloadPhase` where `isDeload === true`), while leaving all `PlannedSession` completions untouched.
- _Avoid_: permanent plan reorder, temporary tab state, skipped session deletion.

### `TrainingDay`

- **Definition**: An athlete's local training day boundary using a `04:00` local-time cutoff (`00:00–03:59` belongs to the preceding training day), keeping late-night and midnight-crossing workouts anchored to a single coherent training day across cycle transitions and coaching sessions.
- _Avoid_: calendar midnight cut, UTC day boundary.

### `VolumeLandmarks` (Dr. Mike Israetel Hypertrophy Model)

Scientific effective-set thresholds per `MuscleGroup`: for logged training history, landmark tiers (`MEV`/`MAV`/`MRV`) are classified against **EWMA-smoothed effective weekly sets** (`sets`, stable against schedule shifts) with empirical `e1RM` trend overrides while displaying current Mon–Sun calendar-week effective sets (`isoWeekSets`); for `PlannedWeeklyVolume`, tiers are classified statically against resolved personal landmarks on regular base plans (and suppressed in favor of neutral deload styling under an active `DeloadOverlay`).

- **`MV` (Maintenance Volume)**: The low weekly set dose (`~2–4` hard working sets per muscle group at high intensity) required to preserve existing muscle mass without dedicating full growth volume or a standalone training day.
- **`MEV` (Minimum Effective Volume)**: The minimum weekly effective sets required to stimulate muscle hypertrophy (for `Front Delts`, `4` effective sets are normally met through horizontal and incline pressing with `0` direct isolation sets).
- **`MAV` (Maximum Adaptive Volume)**: The optimal volume range (`mavLow` to `mavHigh`) yielding the greatest hypertrophic gains.
- **`MRV` (Maximum Recoverable Volume)**: The upper limit of volume from which an athlete can recover. Exceeding MRV results in accumulated systemic fatigue and performance regression.
- **Landmark States**:
  - `detraining`: Weekly volume is below maintenance (`< MV`), risking muscle loss.
  - `below_MEV`: Maintenance zone (`>= MV` to `< MEV`): preserves existing muscle without sufficient stimulus for growth.
  - `at_MEV`: Minimum effective growth threshold (`MEV` to `< mavLow`).
  - `at_MAV`: Optimal hypertrophy corridor (`mavLow` to `< mavHigh`).
  - `approaching_MRV`: High fatigue accumulation (`mavHigh` to `< MRV`); deload approaching.
  - `above_MRV`: Overreaching / overtraining state (`>= MRV`) requiring immediate deload.

### `PlannedWeeklyVolume`

- **Definition**: The cycle-averaged weekly direct and effective working-set distribution prescribed by a `TrainingPlan` per `MuscleGroup` across all distinct cycle weeks (`total / distinctWeeks`), paired with per-week range, planned weekly session frequency (deduplicated per session, counting purely indirect sessions only at `>= 1.0` effective sets), and contributing exercises. Serves as the single planned-volume baseline across `PlanAudit` (which additionally checks peak-week limits to prevent averaging-masking), coaching context, and plan telemetry; evaluated statically against resolved `VolumeLandmarks` on regular base plans (positively confirming `maintain` muscles within their maintenance corridor) and projected uniformly against the base plan during an active `DeloadOverlay`.
- _Avoid_: Week-1-only volume, actual logged volume, muscle table.

### `PhysiologicalMetric`

- **Definition**: Empirically discovered per-muscle personal volume bounds (`personalMAV`, `personalMRV`) stored in `profile` and merged via `resolveVolumeLandmarks` — expanding `mavHigh` only upward (`<= +30%`), clamping smoothed `MRV` within `[-25%, +30%]` of population defaults, and decaying linearly back to baseline between 90 and 180 days.
- _Avoid_: custom targets, landmark flags, adaptive overrides.

### `SystemicPhase`

- **Definition**: The athlete's high-level systemic training state (`Build`, `Maintain`, `Deload`, or `Inactive`), derived deterministically from an active `DeloadPhase`, `ACWR`, and the share of muscle groups currently at `MAV` or approaching `MRV`.
- _Avoid_: training status, cycle mode, readiness badge.

### `ACWR` (Acute:Chronic Workload Ratio)

- **Definition**: Ratio of acute training workload (7-day EWMA of RPE-weighted sets) to chronic training workload (28-day EWMA).
- **Zones**: `< 0.6` signals `Inactive` / low relative workload; **0.8–1.3** is the sweet spot for progressive overload; **> 1.5** marks an acute spike evaluated alongside `FatigueTrigger` signals.

### `EWMA` (Exponentially Weighted Moving Average)

- **Definition**: Statistical smoothing method applied to daily sets and tonnage.
- **Purpose**: Prevents single-day boundary spikes or schedule shifts (e.g. moving a session from Sunday to Monday) from creating artificial volume anomalies.

### `e1RM` (Estimated 1-Repetition Maximum)

- **Definition**: The calculated maximal load an athlete could lift for a single rep with good form.
- **Formulas**: Computed using validated models (Epley for low reps, Mayhew for higher reps, and the Zourdos RPE-to-%1RM lookup table) based on logged weight, reps completed, and RPE/RIR.

### `ExerciseMetadata`

- **Definition**: The canonical biomechanical and equipment profile of an exercise — comprising its primary and secondary `MuscleGroup` activations, equipment station (`barbell`, `dumbbell`, `cable`, `machine`, `bodyweight`, or `other`), biomechanical movement pattern, and whether it uses a pair of dumbbells loaded simultaneously — authored directly on planned and recommended exercises and cached per exercise name for historical and off-plan training logs.
- _Avoid_: exercise name regex, equipment heuristic, muscle-only map.

### `LoadPrescription`

- **Definition**: The structured load target of a planned or recommended exercise — pairing an explicit load classification (`external`, `bodyweight`, `weighted_bodyweight`, or `none`) with an optional positive load in kilograms (representing total combined weight for paired dumbbells, or added external load for weighted bodyweight movements, and omitted for pure bodyweight or unloaded exercises).
- _Avoid_: `targetWeight` string, bodyweight regex, pair-weight string (`2x20kg`).

### `TargetMetric`

- **Definition**: The structured per-set performance target of a planned or recommended exercise — discriminated explicitly as repetitions (integer lower and upper bounds), timed duration (seconds), or distance (meters), mutually exclusive per exercise.
- _Avoid_: free-text `targetReps` duration string, legacy exercise upcaster, rep-range string parser.

### `ProgressionPrescription`

- **Definition**: Deterministic per-exercise recommendation for the next working session (`increase_load`, `push_reps`, `hold`, `reduce_load`, `swap`, or `deload`), including an equipment- and history-quantized target load (always stored and prescribed as total combined weight for dumbbell movements), target rep corridor, target RPE, and structured rationale code.

### `ExerciseAdherence`

- **Definition**: Per-exercise comparison between the most recently prescribed workout target (`recommendedWorkout` or `TrainingPlan` fallback) and the athlete's actually logged working sets (`exceeded`, `met`, `missed_reps`, `missed_floor`, `weight_adjusted`, or `no_prior_target`).

### `RIR` (Reps in Reserve)

- **Definition**: The number of additional repetitions an athlete could have performed before reaching technical failure (0 RIR = failure, 1 RIR = 1 rep left in tank, etc.).

### `FatigueTrigger`

- **Definition**: Deterministic signals indicating systemic or local overreaching:
  - `performanceDecline`: Sustained multi-session `e1RM` drop across distinct muscle groups; independently sufficient to advise a deload.
  - `sustainedHighRpe`: Repeated high-effort working-set `RPE` or working-set rep collapse at constant/higher load when `RPE` is omitted.
  - `aboveMrv`: Multiple muscle groups chronically exceeding `MRV`.
  - `volumeSpike`: Acute set workload rising sharply above the chronic baseline (secondary supporting signal).
  - `accumulatedWeeks`: Consecutive active training weeks without a completed deload or natural recovery break.
  - `manual`: Athlete-initiated deload.

### `DeloadPhase`

- **Definition**: A planned recovery microcycle designed to dissipate systemic fatigue while preserving neural drive and strength adaptations, where both reduced-volume sessions and full rest days count.
- **Lifecycle**: `none` → `active` → `completed` | `canceled`. Always user-authorized; never silently auto-activated (`shouldDeload` never sets systemic phase to `Deload` without an active `DeloadPhase`). Completed deloads (`>= 72h` / Day 7–14) automatically restart the active `TrainingPlan` at fresh Week 1 (`PostDeloadReentry`); `< 72h` cancelation preserves pre-deload plan progress.
- **Protocol**: Deterministic system-authoritative targets: working sets reduced by `computeDeloadTargetSets` (`1–2 → 1`, `3–4 → 2`, `5–6 → 3` via `Math.max(2, Math.round(plannedSets * 0.55))`), working load reduced by ~`10%` quantized to observed equipment steps (falling back to default step tiers or holding on light isolations where minimum step `> 15%`, while `weighted_bodyweight` bypasses the light hold and may step down to transient `bodyweight`), and `RPE` capped at `6.5`. Unloaded cardio and mobility stretches remain unchanged, while unweighted isometric resistance holds (e.g., Plank, Wall Sit, Dead Hang) receive deload set and `RPE` reductions.
- _Avoid_: `recovery`, `return`.

### `DeloadOverlay`

- **Definition**: Non-destructive, deterministic runtime projection (`projectDeloadWorkout`) of a regular base `TrainingPlan` during an active `DeloadPhase`, substituting deload sets, `-10%` observed-step loads anchored to pre-deload working weights, `RPE 6.5`, and deload focus text across Plan, Workout, Coach, and Log Sheet surfaces without overwriting stored `TrainingPlan` targets.

### `DeloadRotation`

- **Definition**: Ephemeral split advancement during an active `DeloadPhase` using the same `SessionCompletion` engine via a separate `startedAt`-scoped, wrap-aware deload completion state (`hasWrapped` + records) so `UP NEXT` and Coach `[NEXT_SESSION]` rotate cleanly through split days (surviving reloads after wrap-around) without mutating persisted pre-deload base completions.

### `DeloadPhaseContext`

- **Definition**: The single authoritative, point-in-time derivation of an athlete's deload lifecycle state, active/completed calendar pause windows, phase-scoped exercise logs (filtered by explicit `ExerciseLog.isDeload`), and coaching card staleness boundary for a given instant.
- _Avoid_: deload state helper, ad-hoc phase filter.

### `CoachingMode`

- **Definition**: The operational boundary separating clean mesocycle generation (`planning`) from day-to-day session execution and conversational plan edits (`execution`). `planning` builds a fresh `TrainingPlan` exclusively from `AthleteProfile`, logged training history, physiological metrics, and `CycleAudit` without prior chat transcripts; `execution` follows the active `TrainingPlan` and handles live workout coaching and chat-driven adjustments.
- _Avoid_: chat mode, generator flag, prompt mode.

### `MusclePriority`

- **Definition**: An athlete's explicit volume allocation intent for a `MuscleGroup` on `AthleteProfile` (`focus`, `normal`, or `maintain`, defaulting to `normal`). Guides specialization volume targets (`focus` targeting `MAV` in direct sets), standard progression (`normal`), and minimal maintenance dosing (`maintain` capped near `MV` and embedded rather than occupying a standalone session when `focus` muscles exist).
- _Avoid_: muscle focus tag, training preference, priority note.

### `CycleAudit`

- **Definition**: A deterministic structural and physiological evaluation of an athlete's prior `TrainingPlan` and recent training metrics performed before generating a new cycle. It surfaces structural plan defects, untrained or under-dosed muscle groups, overreaching signals, and plateau swaps — gating whether the prior split topology may be carried forward as a read-only continuity reference (only when structurally valid and meaningfully completed) or must be discarded for a clean rebuild.
- _Avoid_: plan score, LLM self-check, prompt history summary.

### `PlanAudit`

- **Definition**: A deterministic two-tier (`hard` / `soft`) verification run on every newly generated or chat-revised `TrainingPlan` before delivery. It checks structural integrity, estimated session duration against the athlete's session time budget (including warm-up, transitions, unilateral cost, and antagonist superset overlap), planned weekly direct and effective sets against `MusclePriority` and `VolumeLandmarks`, and superset hygiene — distinct from `CycleAudit`, which evaluates the _prior_ cycle and historical logs before planning.
- _Avoid_: plan validator regex, LLM self-check, post-process clamp.

### `PlanProposal`

- **Definition**: An explicit, `PlanAudit`-verified multi-week `TrainingPlan` draft attached to an `execution`-mode coaching reply for athlete review (`pending`, `applied`, or `superseded`). Surfaced as a compact summary card with a full-cycle preview and 1-tap confirmation rather than silently overwriting the active `TrainingPlan` or wiping chat history; only the latest proposal in a conversation remains actionable.
- _Avoid_: auto-applied chat plan, silent plan overwrite, chat workout card.

### `DeloadProposal`

- **Definition**: An explicit, non-destructive `DeloadPhase` recommendation attached to an `execution`-mode coaching reply for athlete confirmation (`pending`, `accepted`, or `superseded`). Surfaced as a compact 1-tap confirmation card displaying the coach's rationale alongside deterministic protocol targets rather than silently auto-activating a deload from chat text; only the latest proposal remains actionable while no deload is active.
- _Avoid_: silent `startDeload` flag, deload intent regex, auto-activated chat deload.

### `TrainingPhaseSnapshot`

- **Definition**: The single authoritative point-in-time view of an athlete's active training state — composing `TrainingDay`, `DeloadPhaseContext`, `TrainingPlan`, `SessionCompletion` records, `DailySessionSelection`, base vs. overlaid sessions (`displayedSessions`), the single active session shared across `HomeTab`, `PlanTab`, and AI Coach (`[NEXT_SESSION]`), active workout, and explicitly bound coaching card validity across all training surfaces.
- _Avoid_: tab view state, duplicate plan projection.

### `PrescriptionMode`

- **Definition**: Explicit per-exercise intent classification (`standard`, `pain_modified`, `user_override`) indicating whether an exercise prescription follows deterministic system rules (normal progression or deload) or an athlete- or pain-driven exception.
- _Avoid_: regex intent guess, post-process override heuristic.

### `DeloadCheckIn`

- **Definition**: A soft proactive coaching prompt surfaced after consecutive active training weeks without a completed deload or natural recovery break, distinct from a reactive fatigue alert and deferrable by the athlete.
- _Avoid_: forced deload, reactive alert.

### `PostDeloadReentry`

- **Definition**: The 7-day transition window immediately following a completed `DeloadPhase`, guiding conservative Week 1 effort (`RPE 7.5`) exclusively through progression calculations and the AI Coach without mutating or overlaying base plan targets in client UI.
- _Avoid_: return phase, recovery phase.

### `Superset`

- **Definition**: Two non-competing or antagonistic exercises (Antagonist Paired Set) performed in alternating sequence with equal working set counts ($N_A = N_B$) and intra-pair rest sufficient to preserve local muscle recovery, without pairing heavy systemic axial compounds together or inserting prime-mover static stretches between heavy working sets. Represented visually in training plan lists as separated, labeled groups with continuous vertical accent indicator lines.

### `RankTier`

- **Definition**: One of the 18 concrete long-term training progression milestones in `sharedKernel` (`foundation` through `pinnacle`), pairing a minimum level threshold with a localized athletic title and a `RankAvatar`.
- _Avoid_: Level, badge, rank image.

### `RankBracket`

- **Definition**: One of the 6 overarching progression tiers (`Rookie`, `Athlete`, `Pro`, `Elite`, `World Class`, `Apex`) that group `RankTier` stages into distinct semantic and visual epochs.
- _Avoid_: League, division, tier group.

### `RankAvatar`

- **Definition**: The illustrated athletic portrait representing a `RankTier` for the athlete's chosen `AvatarPreference`, communicating long-term progression through physique, training gear, environment, and controlled lighting or atmospheric effects.
- _Avoid_: Profile picture, skin, icon.

### `AvatarPreference`

- **Definition**: The athlete's opt-in visual avatar configuration owned as a `sharedKernel` primitive (`{ gender, startBuild }`) and persisted flat on `AthleteProfile` in `profile` as `avatarGender` (`male` | `female`) and `avatarStartBuild` (`lean` | `standard` | `full`, applied only during the `Rookie` `RankBracket` before merging into a unified athletic track per gender)—intentionally decoupled from `fitnessGoal`.
- _Avoid_: Body type, fitness goal avatar, biological sex.

---

## 3. Monetization & Access Control

### `Entitlement`

- **Definition**: The authoritative right of an athlete to invoke AI coaching capabilities at a given moment, conferred by an active `Subscription`, an active `InviteGrant`, or remaining `FreeAllowance`.
- _Avoid_: Paid flag, VIP status, account tier.

### `FreeAllowance`

- **Definition**: A finite, one-time starter budget of complimentary AI coaching requests granted to every newly registered athlete before a `Subscription` is required.
- _Avoid_: Free tier, demo mode, token credit.

### `Subscription`

- **Definition**: A recurring paid membership plan that grants continuous `Entitlement` while active or within a payment grace period.
- _Avoid_: Package, license, pass.

### `InviteGrant`

- **Definition**: Complimentary `Entitlement` granted to an invited tester via a redeemable invitation code, optionally bounded by an expiration date and subject to fair-use quotas. Beta evaluation logging consent for `InviteGrant` redemptions is governed by `ADR-0003` (implemented in `TICKET-025`).
- _Avoid_: Paywall bypass, cheat code, promo coupon.

### `TokenUsage`

- **Definition**: The metered AI consumption of a model invocation across input, cached input, output, and reasoning tokens, used to determine average and per-athlete AI unit costs.
- _Avoid_: Payload cost, request weight.

---

## 4. Architecture & Codebase Concepts

### Strict DDD Layering (4 Layers)

1. **`domain/`**: Pure business logic, entities, value objects, domain rules. **Zero** external, infrastructure, or UI dependencies.
2. **`application/`**: Use cases, ports, and orchestrators. Coordinates domain objects and returns `neverthrow` Result types.
3. **`infrastructure/`**: Adapters for external I/O (Google Sheets, GenAI SDK, LocalStorage). Implements Anti-Corruption Layers (ACL).
4. **`presentation/`**: Pinia stores, view-model composables (`use*ViewModel`), and Vue components. Top-level tab views delegate strictly to view-models.

### Layer Facades

- All imports across modules and layers must pass through barrel index files (`@/modules/{module}/{layer}`). Deep imports into module internals (e.g. `@/modules/aiCoach/domain/trainingPlan`) are strictly banned by `architecture.boundaries.test.ts`.

### Anti-Corruption Layer (ACL)

- An infrastructure translation layer (built with `Zod` schemas) that validates and transforms raw external vendor data (Google Sheets rows, Gemini AI JSON responses) into trusted domain entities before entering the application.

### Seam

- The public boundary where a module's behavior is tested without reaching into internal private details. Tests are written against seams, never internal state.

### `neverthrow` Flow

- Functional error handling primitives (`Result<T, E>`, `ResultAsync<T, E>`, `ok`, `err`). Used across application and infrastructure layers to eliminate thrown runtime exceptions and force compile-time error handling.
