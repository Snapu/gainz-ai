# ADR-0007: Planning-Mode Context Isolation, Cycle Audit, and Deferred Streaming

Status: accepted

## Context

When generating a new 2-week `TrainingPlan` (`CoachingMode = "planning"`), three interacting failure modes produced severely degraded programs in production (such as recycling 4 upper-body exercises across all 10 sessions including Lower Body days, and shrinking sessions to 2 exercises):

1. Prior chat transcripts (`previousMessages`) and the single-session `# plan` summary leaked into `planning` mode, anchoring regeneration on a rejected first session while empty `# exercises` combined with a strict reuse-only naming rule blocked introducing missing resistance movements.
2. Streaming `coachMessage` previews during `planning` triggered `markCommitted()` before the trailing `trainingPlan` JSON finished arriving, making post-stream validation retries (`RetryableModelError`) unreachable.
3. Reusing `dto.activePlan` to carry prior-cycle continuity into `planning` would collide with downstream `postProcess` deload clamping and `deriveCoachRequestKind` semantics.

## Decision

1. **Strict Planning-Mode Context Isolation**: `mode === "planning"` excludes `previousMessages` and `# plan` from prompt assembly, recent-exercise extraction, and multi-turn model contents, while unconditionally including profile goals (`# goals`), training pattern, `# history`, and `# logs`.
2. **Separated `previousCycle` Projection & Shared Deterministic `CycleAudit`**: `CoachingIntent` keeps `activePlanForPrompt = undefined` in `planning` mode and exposes a separate `previousCycleForAudit` (mapped to an optional `dto.previousCycle` reusing the existing plan schema). The Edge Function runs the same deterministic plan-integrity validator on both `dto.previousCycle` (input audit) and generated `advice.trainingPlan` (output gate). Prior split topology is emitted as a read-only, set-/weight-free skeleton (`# previous_cycle`) only when the prior plan passes integrity validation, matches current weekly frequency, and achieved meaningful execution (`>= workoutDaysPerWeek` or `>= 50%` completed sessions); defective or abandoned plans are discarded without leaking their exercises and surfaced via `# cycle_audit` alongside untrained (`0`-set) muscle-group gaps.
3. **Deferred Validation Before SSE Completion in Planning Mode**: In `mode === "planning"`, premature `preview` emission is disabled (the SSE response remains open with keepalive comments until Zod and plan-integrity validation succeed), and primary-attempt wall time is bounded so fallback models (`gemini-3.8-flash` -> `gemini-3.5-flash-lite`; `gemini-2.5-flash` is excluded because it produces `invalid-json` under our `responseJsonSchema`) can always execute on retryable validation or upstream failures.

## Considered Options

- **Option 1 (No prior-cycle context in `planning`)**: Simpler DTO, but loses split topology across completed 2-week cycles, encouraging 14-day split-hopping that disrupts motor learning, the Repeated Bout Effect, and longitudinal `e1RM` continuity.
- **Reusing `dto.activePlan` in `planning` mode**: Avoids one optional DTO field, but couples fresh plan generation to `postProcess` deload base-plan lookups and `initial_plan` vs. `plan_regeneration` telemetry.
- **Keeping `preview` streaming enabled in `planning` mode**: Shows text earlier, but commits the stream before `trainingPlan` arrives and renders post-stream structural integrity retries dead code.

## Consequences

- Planning calls do not render incremental `coachMessage` text previews before the full plan passes validation; the client displays `UiTelemetryLoader` over an SSE keepalive stream until the verified `complete` event arrives.
- Both `planning` and `execution` use the Gemini 3 2-model chain (`gemini-3.8-flash` -> `gemini-3.5-flash-lite`) matching `MAX_MODEL_ATTEMPTS = 2`; `gemini-2.5-flash` is excluded due to `invalid-json` failures under our `responseJsonSchema`, while `planning` relies on `validateTrainingPlanIntegrity` and clean prompt isolation to keep fallback plans structurally sound.
- Future contributors must not re-enable `preview` emission in `planning` mode or merge `previousCycle` into `activePlan` without redesigning the retry and deload-clamping contracts.
