import type { TrainingPlan } from "./trainingPlan";
import type { CoachingMode } from "./types";

export interface CoachingIntent {
  effectiveMode: CoachingMode;
  /** The plan to expose to the model as `# program`. Undefined when a fresh plan is generated. */
  activePlanForPrompt: TrainingPlan | undefined;
  /**
   * The prior plan exposed in `"planning"` mode strictly for deterministic `CycleAudit`
   * (structural defect check + optional continuity skeleton when meaningfully completed).
   * Undefined in `"execution"` mode or when no prior plan with sessions exists.
   */
  previousCycleForAudit: TrainingPlan | undefined;
}

/**
 * Determines whether a coaching request must run in full mesocycle "planning" mode.
 * Enforces domain rule: if no active plan exists, or the caller explicitly requests
 * a full plan regeneration (`requestedMode === "planning"`), the AI must generate
 * a complete TrainingPlan alongside today's workout.
 * Conversational plan edits when an active plan already exists stay in `"execution"`
 * mode, letting the LLM decide whether to populate the optional `trainingPlan`.
 */
export function resolveEffectiveCoachingMode(options: {
  requestedMode?: CoachingMode;
  hasActivePlan: boolean;
}): CoachingMode {
  if (options.requestedMode === "planning" || !options.hasActivePlan) {
    return "planning";
  }
  return "execution";
}

/**
 * Resolves the effective coaching mode together with the plan context for the prompt.
 * - Planning omits `# program` (`activePlanForPrompt`) so a fresh cycle is built, while exposing
 *   a non-empty prior plan solely for deterministic `CycleAudit` (`previousCycleForAudit`).
 * - Execution includes `# program` so the AI can follow or adjust the existing program.
 */
export function resolveCoachingIntent(options: {
  requestedMode?: CoachingMode;
  activePlan?: TrainingPlan | null;
}): CoachingIntent {
  const hasActivePlan = Boolean(options.activePlan && options.activePlan.sessions.length > 0);
  const effectiveMode = resolveEffectiveCoachingMode({
    requestedMode: options.requestedMode,
    hasActivePlan,
  });

  const activePlanForPrompt =
    effectiveMode === "planning" ? undefined : (options.activePlan ?? undefined);
  const previousCycleForAudit =
    effectiveMode === "planning" && hasActivePlan ? (options.activePlan ?? undefined) : undefined;

  return { effectiveMode, activePlanForPrompt, previousCycleForAudit };
}
