import type {
  EquipmentStation,
  ExerciseMovementPattern,
  LoadType,
  SessionFocusType,
  TargetMetric,
} from "@shared-edge/planMath";
import type { Entitlement } from "@/modules/billing/domain";
import type { Event } from "@/modules/events/domain";
import type { UserProfile } from "@/modules/profile/domain";
import type { PriorPrescriptionTarget, TrainingInsights } from "@/modules/trainingInsights/domain";
import type { ExerciseLog } from "@/modules/trainingLogs/domain";
import type { TrainingSummary } from "@/modules/trainingSummary/domain";
import type { TrainingPhaseSnapshot } from "./trainingPhaseSnapshot";
import type { TrainingPlan } from "./trainingPlan";

/**
 * AI Coach domain types and contracts.
 * Framework-agnostic request/response models for coaching orchestration.
 */

export type CoachingMode = "planning" | "execution";

export interface CoachingAdviceRequest {
  accessToken: string | undefined;
  clientRequestId?: string;
  locale?: string;
  userProfile: UserProfile;
  insights: TrainingInsights;
  exerciseLogs: ExerciseLog[];
  trainingSummaries: TrainingSummary[];
  previousMessages: CoachingMessage[];
  events?: Event[];
  question?: string;
  mode?: CoachingMode;
  activePlan?: TrainingPlan | null;
  pendingProposal?: CoachingAdvice["trainingPlan"] | null;
  phaseSnapshot: TrainingPhaseSnapshot;
  priorPrescriptions?: Record<string, PriorPrescriptionTarget>;
  onStreamPreview?: (textSoFar: string) => void;
  onEntitlementUpdate?: (entitlement: Entitlement) => void;
}

export interface CoachWorkoutContext {
  trainingDay: string;
  planCreatedAt?: string;
  sessionId?: string | "off_plan";
}

export type CoachingMessage = {
  id: string;
  role: "user" | "coach";
  content: string;
  sessionId: string;
  /** ISO timestamp of when this message was created. Used to find new sets since last coaching advice. */
  timestamp: string;
  logsCount: number;
  logsChecksum?: string;
  workoutContext?: CoachWorkoutContext;
  /** ISO timestamp persisted when the user explicitly adopts a chat PlanProposal from this message. */
  planProposalAppliedAt?: string;
  /** ISO timestamp persisted when the user explicitly accepts a chat DeloadProposal from this message. */
  deloadProposalAcceptedAt?: string;
};

export type CoachingAdviceError =
  | "unauthorized"
  | "payment-required"
  | "rate-limit-exceeded"
  | "generate-content-stream-failed"
  | "coaching-request-failed"
  | "coaching-request-server-error";

export interface CoachingAdviceResult {
  advice: CoachingAdvice;
  entitlement?: Entitlement;
  requestPayload?: string;
}

export type RecoverCoachingAdviceError = CoachingAdviceError | "not-found" | "server-failed";

export type RecoverCoachingAdviceResult =
  | { status: "completed"; advice: CoachingAdvice; entitlement?: Entitlement }
  | { status: "processing" };

export interface ExerciseCleanupResult {
  classifications: Array<{
    exerciseName: string;
    primaryMuscle: string;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
    equipmentType?: EquipmentStation;
    movementPattern?: ExerciseMovementPattern;
    isPairedDumbbell?: boolean;
    confidence: number;
  }>;
  entitlement?: Entitlement;
}

export interface SuggestedFollowUp {
  label: string;
  prompt: string;
}

/**
 * Sanitizes and validates suggested follow-up prompts from any source (LLM, cache, store).
 * Enforces non-empty strings, trims whitespace, deduplicates by prompt and label,
 * and caps the array to a maximum of 4 suggestions.
 */
export function sanitizeSuggestedFollowUps(items: unknown): SuggestedFollowUp[] | undefined {
  if (!Array.isArray(items)) return undefined;

  const seenPrompts = new Set<string>();
  const seenLabels = new Set<string>();
  const sanitized: SuggestedFollowUp[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const sf = item as { label?: unknown; prompt?: unknown };
    if (typeof sf.label !== "string" || typeof sf.prompt !== "string") continue;

    const label = sf.label.trim();
    const prompt = sf.prompt.trim();
    const promptKey = prompt.toLowerCase();
    const labelKey = label.toLowerCase();

    if (!label || !prompt || seenPrompts.has(promptKey) || seenLabels.has(labelKey)) continue;

    seenPrompts.add(promptKey);
    seenLabels.add(labelKey);
    sanitized.push({ label, prompt });

    if (sanitized.length >= 4) break;
  }

  return sanitized.length > 0 ? sanitized : undefined;
}

export interface DeloadProposal {
  reason: string;
}

export interface CoachingAdvice {
  scratchpad?: string;
  coachMessage: string;
  /** Explicit user-authorized deload recommendation rendered as a 1-tap confirmation card in chat. */
  deloadProposal?: DeloadProposal;
  /** Set by Edge post-processing when deload targets on recommendedWorkout were corrected. */
  deloadAdjusted?: boolean;
  suggestedFollowUps?: SuggestedFollowUp[];
  recommendedWorkout?: {
    exerciseName: string;
    targetSets: number;
    targetMetric?: TargetMetric;
    targetRepsMin?: number;
    targetRepsMax?: number;
    targetDurationSeconds?: number;
    targetDistanceMeters?: number;
    loadType?: LoadType;
    targetWeightKg?: number;
    targetRpe?: number;
    restSeconds?: number;
    isMetabolicProtocol?: boolean;
    notes?: string;
    supersetId?: string;
    primaryMuscle?: string;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
    movementPattern?: ExerciseMovementPattern;
    equipmentType?: EquipmentStation;
    isPairedDumbbell?: boolean;
    isUnilateral?: boolean;
  }[];
  trainingPlan?: {
    cycleWeeks: number;
    sessions: PlannedSessionInput[];
  };
}

export type SessionCompletionSource = "auto" | "manual";

export interface SessionCompletion {
  sessionId: string;
  completedTrainingDay: string;
  completedAt: string;
  source: SessionCompletionSource;
}

export interface DeloadCompletionState {
  deloadStartedAt: string;
  planCreatedAt: string;
  hasWrapped: boolean;
  records: SessionCompletion[];
}

export type DailySessionSelection =
  | {
      kind: "planned";
      sessionId: string;
      trainingDay: string;
      planCreatedAt: string;
      selectedAt: string;
    }
  | {
      kind: "off_plan";
      trainingDay: string;
      planCreatedAt: string;
      selectedAt: string;
    };

export interface PlannedSession {
  /** Deterministic weekday-independent slot identity: W{weekNumber}-S{ordinalInWeek}. */
  id: string;
  weekNumber: number;
  sessionLabel: string;
  focusDescription: string;
  sessionFocus?: SessionFocusType;
  exercises: PlannedExercise[];
}

export type PlannedSessionInput = Omit<PlannedSession, "id"> & { id?: string };

export type PrescriptionMode = "standard" | "pain_modified" | "user_override";

export interface PlannedExercise {
  exerciseName: string;
  targetSets: number;
  targetMetric?: TargetMetric;
  targetRepsMin?: number;
  targetRepsMax?: number;
  targetDurationSeconds?: number;
  targetDistanceMeters?: number;
  loadType?: LoadType;
  targetWeightKg?: number;
  targetRpe?: number;
  restSeconds?: number;
  notes?: string;
  supersetId?: string;
  isMetabolicProtocol?: boolean;
  primaryMuscle?: string;
  secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
  movementPattern?: ExerciseMovementPattern;
  equipmentType?: EquipmentStation;
  isPairedDumbbell?: boolean;
  isUnilateral?: boolean;
  prescriptionMode?: PrescriptionMode;
}
