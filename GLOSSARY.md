# Gainz AI – Domain Glossary & Ubiquitous Language

This glossary establishes the **Ubiquitous Language** for Gainz AI across all Bounded Contexts. All agents, specifications, tests, and code implementations must adhere to these definitions and naming conventions.

---

## 1. Bounded Contexts (`src/modules/`)

| Bounded Context        | Responsibility                                                                                                              | Key Domain Aggregates & Types                                                                                                                                                       |
| :--------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`aiCoach`**          | AI-driven mesocycle planning, workout generation, exercise classification, and coaching advice.                             | `TrainingPlan`, `PlannedSession`, `PlannedExercise`, `CoachingAdvice`, `CoachingMode`, `DeloadRotation`, `TrainingPhaseSnapshot`, `PrescriptionMode`                                |
| **`trainingInsights`** | Exercise science calculations: fatigue detection, ACWR, e1RM, volume landmarks, rest intervals.                             | `SystemicPhase`, `VolumeLandmarks`, `ACWR`, `ExerciseE1RM`, `FatigueInsight`, `DeloadCheckIn`, `ExerciseMuscleMap`, `ProgressionPrescription`, `ExerciseAdherence`, `DeloadOverlay` |
| **`trainingLogs`**     | Workout recording, set logging (weight, reps, RIR), and exercise history.                                                   | `ExerciseLog`, `WorkoutSession`, `LoggedSet`                                                                                                                                        |
| **`trainingSummary`**  | Aggregated session stats, weekly training tonnage, and volume rollups.                                                      | `TrainingSummary`, `WeeklySummary`                                                                                                                                                  |
| **`deload`**           | Fatigue-driven deload lifecycles, volume reduction recommendations, and append-only deload history.                         | `DeloadPhase`, `DeloadStatus`, `DeloadPhaseContext`                                                                                                                                 |
| **`events`**           | Real-world life and health events affecting training (sickness, travel, injury).                                            | `HealthEvent`, `ScheduleEvent`                                                                                                                                                      |
| **`profile`**          | Athlete biometrics, lifting experience, equipment access, and API keys.                                                     | `AthleteProfile`, `EquipmentAccess`, `PhysiologicalMetric`                                                                                                                          |
| **`sharedKernel`**     | Cross-domain domain primitives, muscle group definitions, fatigue triggers, date/time utils, and athlete progression ranks. | `MuscleGroup`, `FatigueTriggerId`, `DateIsoString`, `UserProgress`, `RankTier`, `RankBracket`, `RankAvatar`, `AvatarPreference`                                                     |
| **`platform`**         | Technical infrastructure adapters: Google Sheets sync, LocalStorage, rest timer, network status.                            | `SheetsClient`, `OfflineQueue`, `RestTimer`                                                                                                                                         |
| **`auth`**             | Google OAuth authentication, session tokens, and identity state.                                                            | `AuthSession`, `UserIdentity`                                                                                                                                                       |
| **`billing`**          | Athlete access entitlements, recurring subscriptions, tester invite grants, and AI cost metrics.                            | `Entitlement`, `FreeAllowance`, `Subscription`, `InviteGrant`, `TokenUsage`                                                                                                         |
| **`migration`**        | Schema upcasters and historical data migrations.                                                                            | `SchemaMigration`, `LegacyExerciseUpcaster`                                                                                                                                         |

---

## 2. Sports Science & Training Primitives

### `TrainingPlan`

- **Definition**: The central Aggregate Root in `aiCoach`. Represents a structured mesocycle consisting of 1 to 4 microcycle weeks (`cycleWeeks`) and scheduled sessions (`PlannedSession[]`).
- **Invariants**:
  - `cycleWeeks` is constrained between 1 and 4 weeks.
  - Days of the week (`dayOfWeek`) are normalized (0–6) without duplicate scheduling on the same day within a single week.
  - Next session determination and cycle completion are methods on the aggregate, never recomputed in UI layers.
  - **Base-plan immutability**: A stored `TrainingPlan` always stores regular non-deloaded working targets (full sets, working loads, normal working `RPE`), even when generated or updated during an active `DeloadPhase`. Active deload adjustments are projected transiently via `DeloadOverlay`.
  - **Pause-aware cycle clock**: Cycle bucketing (`isInCurrentCycle`), expiration (`isExpired`), and current week computation accept `pausedRanges` (derived from `DeloadPhase` exclusion windows) so active deload days do not trigger silent calendar rollovers. Upon completed deload end (`>= 72h`), the plan automatically restarts at fresh Week 1 anchored to `endsAt`; `< 72h` cancelation preserves prior cycle progress.

### `VolumeLandmarks` (Dr. Mike Israetel Hypertrophy Model)

Scientific set thresholds per muscle group: landmark tiers (`MEV`/`MAV`/`MRV`) are classified against **EWMA-smoothed effective weekly sets** (`sets`, stable against schedule shifts) with empirical `e1RM` trend overrides, while the muscle activation map displays current Mon–Sun calendar-week effective sets (`isoWeekSets`).

- **`MEV` (Minimum Effective Volume)**: The minimum weekly direct/effective sets required to stimulate muscle hypertrophy.
- **`MAV` (Maximum Adaptive Volume)**: The optimal volume range (`mavLow` to `mavHigh`) yielding the greatest hypertrophic gains.
- **`MRV` (Maximum Recoverable Volume)**: The upper limit of volume from which an athlete can recover. Exceeding MRV results in accumulated systemic fatigue and performance regression.
- **Landmark States**:
  - `detraining`: Weekly volume is below maintenance (`< MEV / 2`), risking muscle loss.
  - `below_MEV`: Maintenance zone (`>= MEV / 2` to `< MEV`): preserves existing muscle without sufficient stimulus for growth.
  - `at_MEV`: Minimum effective growth threshold (`MEV` to `< mavLow`).
  - `at_MAV`: Optimal hypertrophy corridor (`mavLow` to `< mavHigh`).
  - `approaching_MRV`: High fatigue accumulation (`mavHigh` to `< MRV`); deload approaching.
  - `above_MRV`: Overreaching / overtraining state (`>= MRV`) requiring immediate deload.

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
- **Protocol**: Deterministic system-authoritative targets: working sets reduced by `computeDeloadTargetSets` (`1–2 → 1`, `3–4 → 2`, `5–6 → 3` via `Math.max(2, Math.round(plannedSets * 0.55))`), working load reduced by ~`10%` quantized to observed equipment steps (falling back to default step tiers or holding on light isolations where minimum step `> 15%`), and `RPE` capped at `6.5`. Pure timed or distance movements without external load remain unchanged.
- _Avoid_: `recovery`, `return`.

### `DeloadOverlay`

- **Definition**: Non-destructive, deterministic runtime projection (`projectDeloadWorkout`) of a regular base `TrainingPlan` during an active `DeloadPhase`, substituting deload sets, `-10%` observed-step loads anchored to pre-deload working weights, `RPE 6.5`, and deload focus text across Plan, Workout, Coach, and Log Sheet surfaces without overwriting stored `TrainingPlan` targets.

### `DeloadRotation`

- **Definition**: Ephemeral split advancement during an active `DeloadPhase` (`evaluateActiveDeloadCompletedSessions`) that evaluates deload logs against overlaid set counts so `UP NEXT` and Coach `[NEXT_SESSION]` rotate through split days without mutating persisted pre-deload `completedSessions`.

### `DeloadPhaseContext`

- **Definition**: The single authoritative, point-in-time derivation of an athlete's deload lifecycle state, active/completed calendar pause windows, phase-scoped exercise logs (filtered by explicit `ExerciseLog.isDeload`), and coaching card staleness boundary for a given instant.
- _Avoid_: deload state helper, ad-hoc phase filter.

### `TrainingPhaseSnapshot`

- **Definition**: The single authoritative point-in-time view of an athlete's active training state — composing `DeloadPhaseContext`, `TrainingPlan`, base vs. overlaid sessions (`displayedSessions`), next scheduled session, active workout, and coaching card validity across all training surfaces.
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

- **Definition**: Two or more exercises performed back-to-back with zero or minimal rest between them. Represented visually in training plan tables with continuous vertical accent indicator lines.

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
