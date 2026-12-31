import * as Sentry from "@sentry/vue";
import { errAsync, ResultAsync } from "neverthrow";
import { z } from "zod";
import type { Entitlement } from "@/modules/billing/domain";
import { parseEntitlement } from "@/modules/billing/infrastructure";
import { createExerciseMuscleMapRepository } from "@/modules/platform/infrastructure";
import { normalizeEquipmentList } from "@/modules/profile/domain";
import {
  getLearnedMuscleMap,
  learnFromCoachingAdvice,
  VALID_MUSCLE_GROUPS,
} from "@/modules/sharedKernel/application";
import {
  isoDateString,
  type MusclePriorities,
  normalizeMusclePriorities,
} from "@/modules/sharedKernel/domain";
import {
  classifyExercise,
  computeNonE1rmExerciseProgression,
  computeProgressionPrescription,
  type ExerciseStepMetadata,
  getMuscleActivation,
  isWeightedExerciseLog,
  type MuscleActivation,
  normalizeExerciseName,
  type PriorPrescriptionTarget,
  type ProgressionPrescription,
  resolveLatestWorkingLoadFromLogs,
} from "@/modules/trainingInsights/domain";
import type { WorkoutPhase, WorkoutSession } from "@/modules/trainingLogs/domain";
import {
  type CoachingAdvice,
  type CoachingAdviceError,
  type CoachingAdviceRequest,
  type CoachingAdviceResult,
  type CoachingMessage,
  type CoachingMode,
  EQUIPMENT_STATIONS,
  type EquipmentStation,
  EXERCISE_MOVEMENT_PATTERNS,
  type ExerciseMovementPattern,
  extractPriorPrescriptions,
  extractUserQuestion,
  findLatestPendingPlanProposal,
  hasValidTargetMetricValue,
  LOAD_TYPES,
  type LoadType,
  normalizeStructuredExerciseFields,
  type PlannedExercise,
  type PlannedSession,
  type RecoverCoachingAdviceError,
  type RecoverCoachingAdviceResult,
  resolveCoachingIntent,
  SESSION_FOCUS_TYPES,
  type SessionFocusType,
  type SessionSelectionMode,
  sanitizeSuggestedFollowUps,
  TARGET_METRICS,
  type TargetMetric,
  type TrainingPlan,
} from "../domain";
import { AiEdgeHttpError, postAiCoachStream, postAiEdgeFunction } from "./aiEdgeClient";
import { LocalStorageMessageRepository } from "./LocalStorageMessageRepository";

const plannedExerciseResponseSchema = z.object({
  exerciseName: z.string().min(1),
  targetSets: z.number().int().min(1),
  targetMetric: z.enum(TARGET_METRICS),
  targetRepsMin: z.number().finite().nullish(),
  targetRepsMax: z.number().finite().nullish(),
  targetDurationSeconds: z.number().finite().nullish(),
  targetDistanceMeters: z.number().finite().nullish(),
  loadType: z.enum(LOAD_TYPES),
  targetWeightKg: z.number().finite().nullish(),
  targetRpe: z.number().optional(),
  restSeconds: z.number().int().nonnegative().optional(),
  isMetabolicProtocol: z.boolean().optional(),
  prescriptionMode: z.enum(["standard", "pain_modified", "user_override"]).optional(),
  notes: z.string().optional(),
  supersetId: z.string().optional(),
  primaryMuscle: z.string().optional(),
  secondaryMuscles: z
    .array(
      z.object({
        muscleGroup: z.string(),
        contribution: z.number().optional(),
      }),
    )
    .optional(),
  movementPattern: z.enum(EXERCISE_MOVEMENT_PATTERNS).optional(),
  equipmentType: z.enum(EQUIPMENT_STATIONS),
  isPairedDumbbell: z.boolean().nullish(),
  isUnilateral: z.boolean().optional(),
});

const recommendedExerciseResponseSchema = plannedExerciseResponseSchema
  .transform(normalizeStructuredExerciseFields)
  .refine(hasValidTargetMetricValue, {
    message: "Recommended exercise must provide a valid target metric value",
  });

const plannedPlanExerciseResponseSchema = plannedExerciseResponseSchema
  .extend({
    primaryMuscle: z.string().trim().min(1),
    movementPattern: z.enum(EXERCISE_MOVEMENT_PATTERNS),
    equipmentType: z.enum(EQUIPMENT_STATIONS),
  })
  .transform(normalizeStructuredExerciseFields);

const coachAdviceSchema = z.object({
  coachMessage: z.string().min(1),
  scratchpad: z.string().optional(),
  deloadProposal: z.object({ reason: z.string().trim().min(1) }).optional(),
  deloadAdjusted: z.boolean().optional(),
  suggestedFollowUps: z.unknown().optional(),
  recommendedWorkout: z.array(recommendedExerciseResponseSchema).optional(),
  trainingPlan: z
    .object({
      cycleWeeks: z.number().int().min(1),
      sessions: z.array(
        z.object({
          weekNumber: z.number().int().min(1),
          sessionLabel: z.string(),
          focusDescription: z.string(),
          sessionFocus: z.enum(SESSION_FOCUS_TYPES),
          exercises: z.array(plannedPlanExerciseResponseSchema),
        }),
      ),
    })
    .optional(),
});

const coachEndpointResponseSchema = z.union([
  z.object({
    advice: coachAdviceSchema,
    entitlement: z.unknown().optional(),
  }),
  z.object({
    status: z.literal("processing"),
  }),
]);

const recoverEndpointResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("completed"),
    advice: coachAdviceSchema,
    entitlement: z.unknown().optional(),
  }),
  z.object({
    status: z.literal("processing"),
  }),
]);

type TrainingPlanDto = {
  createdAt: string;
  cycleWeeks: number;
  currentWeekNumber: number;
  nextUncompletedSessionKey?: string;
  sessions: Array<{
    id: string;
    weekNumber: number;
    sessionLabel: string;
    focusDescription: string;
    sessionFocus?: SessionFocusType;
    exercises: Array<{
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
    }>;
  }>;
};

export type CoachActionRequestDto = {
  action: "coach";
  clientRequestId?: string;
  mode: CoachingMode;
  muscleGroups: string[];
  locale: string;
  localDate: string;
  nowIso: string;
  workoutPhase: WorkoutPhase;
  workoutStatus: string;
  sessionStartBoundaryMs: number;
  sessionSelection?: SessionSelectionMode;
  daysSinceLastLog?: number;
  question?: string;
  userProfile: {
    age?: number;
    heightCm?: number;
    weightKg?: number;
    fitnessGoal?: CoachingAdviceRequest["userProfile"]["fitnessGoal"];
    fitnessLevel?: CoachingAdviceRequest["userProfile"]["fitnessLevel"];
    workoutDaysPerWeek?: number;
    workoutDurationMinutes?: number;
    workoutLocation?: CoachingAdviceRequest["userProfile"]["workoutLocation"];
    equipmentAccess?: CoachingAdviceRequest["userProfile"]["equipmentAccess"];
    musclePriorities?: MusclePriorities;
    freeUserInput?: string;
  };
  insights: {
    acwr: number | null;
    deloadStatus: CoachingAdviceRequest["insights"]["deloadStatus"];
    deloadEndsAt: string | null;
    deloadTimeRemainingMs: number | null;
    deloadTriggerSnapshot: CoachingAdviceRequest["insights"]["deloadTriggerSnapshot"];
    isInPostDeloadReentry?: boolean;
    daysSinceDeloadEnd?: number;
    fatigue: {
      shouldDeload: boolean;
      reason?: string;
      hasSufficientHistory: boolean;
      decliningExercises: number;
      riskScore: number;
      activeWeeks?: number;
      proactiveDeloadDue?: boolean;
      loadWindow: CoachingAdviceRequest["insights"]["fatigue"]["loadWindow"];
    };
    muscleGroups: Record<
      string,
      {
        sets: number;
        directSets: number;
        landmark:
          | "detraining"
          | "below_MEV"
          | "at_MEV"
          | "at_MAV"
          | "approaching_MRV"
          | "above_MRV";
        frequencyPerWeek: number;
        hoursSinceLastTrained: number | null;
        recoveryReady: boolean;
        trendStatus?: "improving" | "plateau" | "dropping" | "stable";
        isTrendOverridden?: boolean;
      }
    >;
    e1rm: Record<
      string,
      {
        e1rm: number;
        trend: number[];
        trendDates: string[];
        plateau: boolean;
        bestRPE?: number;
        rpeOverloadReady: boolean;
        targetWeightHyp: { low: number; high: number } | null;
        targetWeightStr: { low: number; high: number } | null;
        swapRecommended: boolean;
        primaryMuscle?: string;
        progressionIncrementKg: number;
        progression?: ProgressionPrescription;
      }
    >;
  };
  recentLogs: Array<{
    exerciseName: string;
    reps?: number;
    weight?: number;
    distance?: number;
    duration?: number;
    rpe?: number;
    loggedAt: string;
    localDate: string;
    isDeload?: boolean;
  }>;
  trainingSummaries: Array<{
    year: number;
    month: number;
    workoutDays: number;
    exercises: Array<{
      exerciseName: string;
      sets: number;
      totalReps?: number;
      maxWeight?: number;
      totalVolume?: number;
    }>;
  }>;
  previousMessages: Array<{
    role: "user" | "coach";
    content: string;
    timestamp: string;
  }>;
  events?: Array<{
    type: string;
    dates: string[];
  }>;
  activePlan?: TrainingPlanDto | null;
  pendingProposal?: {
    cycleWeeks: number;
    sessions: TrainingPlanDto["sessions"];
  } | null;
  previousCycle?: (TrainingPlanDto & { completedCount: number }) | null;
  completedSessionKeys?: string[];
};

const NINETY_DAYS_MS = 90 * 86_400_000;
const MAX_PREVIOUS_MESSAGES = 40;
const MAX_RECENT_COACH_WORKOUTS_IN_HISTORY = 2;
const MAX_RECENT_LOGS = 500;
const MAX_SUMMARY_MONTHS = 12;
const MAX_EXERCISES_PER_MONTH = 20;

function sanitizePreviousMessage(
  msg: CoachingMessage,
  includeRecommendedWorkout = true,
): {
  role: "user" | "coach";
  content: string;
  timestamp: string;
} {
  if (msg.role === "user") {
    const question = extractUserQuestion(msg.content);
    const content =
      question ??
      (msg.content.startsWith("# session")
        ? "Please evaluate my workout readiness and recommend today's session."
        : msg.content);
    return {
      role: "user",
      content: content.slice(0, 8000),
      timestamp: msg.timestamp,
    };
  }

  let content = msg.content;
  try {
    const parsed = JSON.parse(msg.content) as {
      coachMessage?: unknown;
      recommendedWorkout?: unknown;
    };
    if (parsed && typeof parsed.coachMessage === "string" && parsed.coachMessage.trim()) {
      content = JSON.stringify({
        coachMessage: parsed.coachMessage,
        ...(includeRecommendedWorkout && Array.isArray(parsed.recommendedWorkout)
          ? { recommendedWorkout: parsed.recommendedWorkout }
          : {}),
      });
    }
  } catch {
    // Plain text fallback preserved
  }

  return {
    role: "coach",
    content: content.slice(0, 8000),
    timestamp: msg.timestamp,
  };
}

function mapPreviousMessagesDto(
  messages: readonly CoachingMessage[],
  effectiveMode: CoachingMode,
): CoachActionRequestDto["previousMessages"] {
  if (effectiveMode === "planning") return [];
  const bounded = messages.slice(-MAX_PREVIOUS_MESSAGES);
  const coachIndicesWithWorkout = new Set<number>();
  for (let i = bounded.length - 1; i >= 0; i--) {
    if (bounded[i]?.role === "coach") {
      coachIndicesWithWorkout.add(i);
      if (coachIndicesWithWorkout.size >= MAX_RECENT_COACH_WORKOUTS_IN_HISTORY) break;
    }
  }
  return bounded.map((msg, idx) => sanitizePreviousMessage(msg, coachIndicesWithWorkout.has(idx)));
}

function inRange(value: number | undefined, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return value >= min && value <= max ? value : undefined;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampOptionalInt(value: number | undefined, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return clampNumber(Math.round(value), min, max);
}

function finiteOrUndefined(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function mapTrainingSummariesDto(
  summaries: CoachingAdviceRequest["trainingSummaries"],
): CoachActionRequestDto["trainingSummaries"] {
  const byMonth = new Map<
    number,
    {
      year: number;
      month: number;
      workoutDays: number;
      exercises: CoachActionRequestDto["trainingSummaries"][number]["exercises"];
    }
  >();

  for (const s of summaries) {
    const year = inRange(Math.round(s.year), 2000, 2100);
    const month = inRange(Math.round(s.month), 1, 12);
    const exerciseName = s.exerciseName.trim().slice(0, 120);
    if (year === undefined || month === undefined || !exerciseName) continue;

    const workoutDays = clampOptionalInt(s.workoutDays, 0, 31) ?? 0;
    const key = year * 12 + month;
    let group = byMonth.get(key);
    if (!group) {
      group = { year, month, workoutDays, exercises: [] };
      byMonth.set(key, group);
    } else if (workoutDays > group.workoutDays) {
      group.workoutDays = workoutDays;
    }

    group.exercises.push(
      compactObject({
        exerciseName,
        sets: clampOptionalInt(s.sets, 0, 10000) ?? 0,
        totalReps: finiteOrUndefined(s.totalReps),
        maxWeight: finiteOrUndefined(s.maxWeight),
        totalVolume: finiteOrUndefined(s.totalVolume),
      }),
    );
  }

  return [...byMonth.entries()]
    .sort(([aKey], [bKey]) => aKey - bKey)
    .slice(-MAX_SUMMARY_MONTHS)
    .map(([, group]) => ({
      year: group.year,
      month: group.month,
      workoutDays: group.workoutDays,
      exercises: group.exercises
        .sort(
          (a, b) =>
            b.sets - a.sets ||
            (b.totalVolume ?? 0) - (a.totalVolume ?? 0) ||
            a.exerciseName.localeCompare(b.exerciseName),
        )
        .slice(0, MAX_EXERCISES_PER_MONTH),
    }));
}

function compactObject<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

function mapUserProfileDto(
  p: CoachingAdviceRequest["userProfile"],
): CoachActionRequestDto["userProfile"] {
  return compactObject({
    age: inRange(p.age, 0, 120),
    heightCm: inRange(p.heightCm, 50, 300),
    weightKg: inRange(p.weightKg, 20, 400),
    fitnessGoal: p.fitnessGoal?.length ? p.fitnessGoal : undefined,
    fitnessLevel: p.fitnessLevel,
    workoutDaysPerWeek: inRange(p.workoutDaysPerWeek, 1, 7),
    workoutDurationMinutes: inRange(p.workoutDurationMinutes, 5, 300),
    workoutLocation: p.workoutLocation,
    equipmentAccess: normalizeEquipmentList(p.equipmentAccess),
    musclePriorities: normalizeMusclePriorities(p.musclePriorities),
    freeUserInput: p.freeUserInput ? p.freeUserInput.slice(0, 2000) : undefined,
  });
}

function mapProgressionDto(p: ProgressionPrescription): ProgressionPrescription {
  return compactObject({
    action: p.action,
    reasonCode: p.reasonCode,
    lastWeightKg: clampNumber(p.lastWeightKg, 0, 1000),
    lastReps: p.lastReps.slice(0, 20).map((r) => clampNumber(Math.round(r), 0, 200)),
    lastMaxRpe:
      typeof p.lastMaxRpe === "number" && Number.isFinite(p.lastMaxRpe)
        ? clampNumber(p.lastMaxRpe, 1, 10)
        : undefined,
    targetRepMin: clampNumber(Math.round(p.targetRepMin), 1, 100),
    targetRepMax: clampNumber(Math.round(p.targetRepMax), 1, 100),
    targetRpe: clampNumber(p.targetRpe, 5, 10),
    stepKg: clampNumber(p.stepKg, 0, 50),
    prescribedWeightKg: clampNumber(p.prescribedWeightKg, 0, 1000),
    allowWeightIncrease: Boolean(p.allowWeightIncrease),
    isIsolation: Boolean(p.isIsolation),
    adherence: compactObject({
      status: p.adherence.status,
      prescribedWeightKg:
        typeof p.adherence.prescribedWeightKg === "number" &&
        Number.isFinite(p.adherence.prescribedWeightKg)
          ? clampNumber(p.adherence.prescribedWeightKg, 0, 1000)
          : undefined,
      prescribedRepsMin: clampOptionalInt(p.adherence.prescribedRepsMin, 1, 100),
      prescribedRepsMax: clampOptionalInt(p.adherence.prescribedRepsMax, 1, 100),
    }),
  });
}

function collectLatestLogTimestampMsByExercise(
  exerciseLogs: CoachingAdviceRequest["exerciseLogs"],
  progressionBoundaryMs?: number,
): Record<string, number> {
  const latest: Record<string, number> = {};
  for (const log of exerciseLogs) {
    if (log.synthetic || log.isDeload || (log.weight ?? 0) <= 0 || (log.reps ?? 0) <= 0) continue;
    const ms = log.loggedAt.getTime();
    if (progressionBoundaryMs != null && ms >= progressionBoundaryMs) continue;
    const key = normalizeExerciseName(log.exerciseName);
    if (!key) continue;
    if (latest[key] == null || ms > latest[key]) {
      latest[key] = ms;
    }
  }
  return latest;
}

function collectActiveInstanceMetadata(
  activeWorkout: readonly PlannedExercise[] | null | undefined,
  activePlan: TrainingPlan | null | undefined,
): Record<string, ExerciseStepMetadata> {
  const map: Record<string, ExerciseStepMetadata> = {};
  const record = (ex: PlannedExercise) => {
    const key = normalizeExerciseName(ex.exerciseName);
    if (!key || map[key]) return;
    if (
      ex.equipmentType === undefined &&
      ex.movementPattern === undefined &&
      ex.isPairedDumbbell === undefined &&
      ex.isUnilateral === undefined &&
      ex.loadType === undefined
    ) {
      return;
    }
    map[key] = {
      equipmentType: ex.equipmentType,
      movementPattern: ex.movementPattern,
      isPairedDumbbell: ex.isPairedDumbbell,
      isUnilateral: ex.isUnilateral,
      loadType: ex.loadType,
    };
  };
  for (const ex of activeWorkout ?? []) record(ex);
  for (const session of activePlan?.sessions ?? []) {
    for (const ex of session.exercises) record(ex);
  }
  return map;
}

function buildNonE1rmProgressionEntry(
  cleanName: string,
  canonical: string,
  exerciseLogs: CoachingAdviceRequest["exerciseLogs"],
  muscleMap: Record<string, MuscleActivation>,
  progressionBoundaryMs: number | undefined,
  insights: CoachingAdviceRequest["insights"],
  primaryGoal: string | undefined,
  priorPrescriptions: Record<string, PriorPrescriptionTarget>,
  now: Date,
  activeMetadataMap: Record<string, ExerciseStepMetadata>,
): CoachActionRequestDto["insights"]["e1rm"][string] | undefined {
  const explicitMetadata = activeMetadataMap[canonical];
  const category = classifyExercise(cleanName, muscleMap, explicitMetadata);
  const progression = computeNonE1rmExerciseProgression({
    exerciseName: cleanName,
    category,
    logs: exerciseLogs,
    sessionStartBoundaryMs: progressionBoundaryMs,
    primaryGoal,
    deloadActive: insights.deloadStatus === "active",
    isInPostDeloadReentry: insights.isInPostDeloadReentry,
    now,
    priorPrescription: priorPrescriptions[canonical],
    overrideMap: muscleMap,
    explicitMetadata,
  });
  if (!progression) return undefined;

  return compactObject({
    e1rm: 0,
    trend: [],
    trendDates: [],
    plateau: false,
    rpeOverloadReady: false,
    targetWeightHyp: null,
    targetWeightStr: null,
    swapRecommended: false,
    primaryMuscle: getMuscleActivation(cleanName, muscleMap)?.primaryMuscle,
    progressionIncrementKg: clampNumber(progression.stepKg, 0, 50),
    progression: mapProgressionDto(progression),
  });
}

function appendNonE1rmProgressionEntries(
  e1rm: CoachActionRequestDto["insights"]["e1rm"],
  seenCanonicals: Set<string>,
  exerciseLogs: CoachingAdviceRequest["exerciseLogs"],
  muscleMap: Record<string, MuscleActivation>,
  progressionBoundaryMs: number | undefined,
  insights: CoachingAdviceRequest["insights"],
  primaryGoal: string | undefined,
  priorPrescriptions: Record<string, PriorPrescriptionTarget>,
  now: Date,
  activeMetadataMap: Record<string, ExerciseStepMetadata>,
): void {
  for (const log of exerciseLogs) {
    if (Object.keys(e1rm).length >= 200) break;
    if (!isWeightedExerciseLog(log)) continue;

    const cleanName = log.exerciseName.trim().slice(0, 120);
    const canonical = normalizeExerciseName(cleanName);
    if (!cleanName || !canonical || seenCanonicals.has(canonical)) continue;
    seenCanonicals.add(canonical);

    const entry = buildNonE1rmProgressionEntry(
      cleanName,
      canonical,
      exerciseLogs,
      muscleMap,
      progressionBoundaryMs,
      insights,
      primaryGoal,
      priorPrescriptions,
      now,
      activeMetadataMap,
    );
    if (entry) e1rm[cleanName] = entry;
  }
}

function mapInsightsDto(
  insights: CoachingAdviceRequest["insights"],
  muscleMap: Record<string, MuscleActivation>,
  exerciseLogs: CoachingAdviceRequest["exerciseLogs"],
  progressionBoundaryMs: number | undefined,
  primaryGoal: string | undefined,
  priorPrescriptions: Record<string, PriorPrescriptionTarget>,
  now: Date,
  activeMetadataMap: Record<string, ExerciseStepMetadata>,
): CoachActionRequestDto["insights"] {
  const muscleGroups: CoachActionRequestDto["insights"]["muscleGroups"] = {};
  for (const [muscle, data] of Object.entries(insights.muscleGroups).slice(0, 25)) {
    const cleanMuscle = muscle.trim().slice(0, 40);
    if (!data || !cleanMuscle) continue;
    muscleGroups[cleanMuscle] = compactObject({
      sets: data.sets,
      directSets: data.directSets,
      landmark: data.landmark,
      frequencyPerWeek: data.frequencyPerWeek,
      hoursSinceLastTrained: data.hoursSinceLastTrained,
      recoveryReady: data.recoveryReady,
      trendStatus: data.trendStatus,
      isTrendOverridden: data.isTrendOverridden ? true : undefined,
    });
  }

  const deloadActive = insights.deloadStatus === "active";
  const effectiveBoundaryMs = deloadActive ? undefined : progressionBoundaryMs;
  const e1rm: CoachActionRequestDto["insights"]["e1rm"] = {};
  const seenCanonicals = new Set<string>();
  for (const [name, data] of Object.entries(insights.e1rm).slice(0, 200)) {
    const cleanName = name.trim().slice(0, 120);
    if (!cleanName) continue;
    const canonical = normalizeExerciseName(name);
    if (canonical) seenCanonicals.add(canonical);
    const explicitMetadata = activeMetadataMap[canonical];
    const category = classifyExercise(name, muscleMap, explicitMetadata);
    const progression = computeProgressionPrescription({
      exerciseName: name,
      category,
      logs: exerciseLogs,
      sessionStartBoundaryMs: effectiveBoundaryMs,
      primaryGoal,
      deloadActive,
      isInPostDeloadReentry: insights.isInPostDeloadReentry,
      now,
      swapRecommended: data.swapRecommended,
      priorPrescription: priorPrescriptions[canonical],
      overrideMap: muscleMap,
      explicitMetadata,
    });
    const stepKg =
      progression?.stepKg ??
      resolveLatestWorkingLoadFromLogs(
        name,
        category,
        exerciseLogs,
        effectiveBoundaryMs,
        undefined,
        muscleMap,
        explicitMetadata,
      ).stepKg;

    e1rm[cleanName] = compactObject({
      e1rm: data.e1rm,
      trend: data.trend.slice(-20),
      trendDates: data.trendDates
        .slice(-20)
        .map((dt) => (dt instanceof Date ? isoDateString(dt) : String(dt))),
      plateau: data.plateau,
      bestRPE: data.bestRPE,
      rpeOverloadReady: data.rpeOverloadReady,
      targetWeightHyp: data.targetWeightHyp,
      targetWeightStr: data.targetWeightStr,
      swapRecommended: data.swapRecommended,
      primaryMuscle: getMuscleActivation(name, muscleMap)?.primaryMuscle,
      progressionIncrementKg: clampNumber(stepKg, 0, 50),
      progression: progression ? mapProgressionDto(progression) : undefined,
    });
  }

  appendNonE1rmProgressionEntries(
    e1rm,
    seenCanonicals,
    exerciseLogs,
    muscleMap,
    effectiveBoundaryMs,
    insights,
    primaryGoal,
    priorPrescriptions,
    now,
    activeMetadataMap,
  );

  return compactObject({
    acwr: insights.acwr,
    deloadStatus: insights.deloadStatus,
    deloadEndsAt: insights.deloadEndsAt,
    deloadTimeRemainingMs: insights.deloadTimeRemainingMs,
    deloadTriggerSnapshot: insights.deloadTriggerSnapshot,
    isInPostDeloadReentry: insights.isInPostDeloadReentry ? true : undefined,
    daysSinceDeloadEnd:
      insights.daysSinceDeloadEnd != null
        ? clampOptionalInt(insights.daysSinceDeloadEnd, 0, 3650)
        : undefined,
    fatigue: compactObject({
      shouldDeload: insights.fatigue.shouldDeload,
      reason: insights.fatigue.reason?.slice(0, 200),
      hasSufficientHistory: insights.fatigue.hasSufficientHistory,
      decliningExercises: insights.fatigue.decliningExercises,
      riskScore: insights.fatigue.riskScore,
      activeWeeks: clampOptionalInt(insights.fatigue.deloadCheckIn?.accumulatedWeeks, 0, 100),
      proactiveDeloadDue: insights.fatigue.deloadCheckIn?.due,
      loadWindow: insights.fatigue.loadWindow,
    }),
    muscleGroups,
    e1rm,
  });
}

function mapRecentLogsDto(
  exerciseLogs: CoachingAdviceRequest["exerciseLogs"],
  now: Date,
): CoachActionRequestDto["recentLogs"] {
  const cutoffMs = now.getTime() - NINETY_DAYS_MS;
  return exerciseLogs
    .filter((log) => log.loggedAt.getTime() >= cutoffMs && log.exerciseName.trim().length > 0)
    .sort((a, b) => a.loggedAt.getTime() - b.loggedAt.getTime())
    .slice(-MAX_RECENT_LOGS)
    .map((log) =>
      compactObject({
        exerciseName: log.exerciseName.trim().slice(0, 120),
        reps: log.reps,
        weight: log.weight,
        distance: log.distance,
        duration: log.duration,
        rpe: log.rpe,
        loggedAt: log.loggedAt.toISOString(),
        localDate: isoDateString(log.loggedAt),
        isDeload: log.isDeload === true ? true : undefined,
      }),
    );
}

function mapPlannedExerciseDto(
  ex: NonNullable<CoachingAdviceRequest["activePlan"]>["sessions"][number]["exercises"][number],
  muscleMap: Record<string, MuscleActivation>,
) {
  const exerciseName = ex.exerciseName.trim().slice(0, 120);
  if (!exerciseName) return null;

  const targetRpe =
    typeof ex.targetRpe === "number" && Number.isFinite(ex.targetRpe)
      ? clampNumber(ex.targetRpe, 1, 10)
      : undefined;

  const fallbackActivation = getMuscleActivation(exerciseName, muscleMap);
  const rawSecondaries = ex.secondaryMuscles?.length
    ? ex.secondaryMuscles
    : fallbackActivation?.secondaryMuscles;
  const secondaryMuscles = rawSecondaries
    ?.slice(0, 6)
    .map((sec) => {
      const muscleGroup = sec.muscleGroup.trim().slice(0, 40);
      if (!muscleGroup) return null;
      return compactObject({
        muscleGroup,
        contribution:
          typeof sec.contribution === "number" && Number.isFinite(sec.contribution)
            ? clampNumber(sec.contribution, 0, 1)
            : undefined,
      });
    })
    .filter((sec): sec is NonNullable<typeof sec> => sec !== null);

  return compactObject({
    exerciseName,
    targetSets: clampOptionalInt(ex.targetSets, 1, 20) ?? 3,
    targetMetric: ex.targetMetric,
    targetRepsMin: clampOptionalInt(ex.targetRepsMin, 1, 100),
    targetRepsMax: clampOptionalInt(ex.targetRepsMax, 1, 100),
    targetDurationSeconds: clampOptionalInt(ex.targetDurationSeconds, 1, 14400),
    targetDistanceMeters: clampOptionalInt(ex.targetDistanceMeters, 1, 100000),
    loadType: ex.loadType,
    targetWeightKg:
      typeof ex.targetWeightKg === "number" &&
      Number.isFinite(ex.targetWeightKg) &&
      ex.targetWeightKg > 0
        ? clampNumber(ex.targetWeightKg, 0, 2000)
        : undefined,
    targetRpe,
    restSeconds: clampOptionalInt(ex.restSeconds, 0, 600),
    notes: ex.notes?.slice(0, 300),
    supersetId: ex.supersetId?.slice(0, 20),
    isMetabolicProtocol: ex.isMetabolicProtocol,
    primaryMuscle: (ex.primaryMuscle ?? fallbackActivation?.primaryMuscle)?.slice(0, 40),
    secondaryMuscles: secondaryMuscles?.length ? secondaryMuscles : undefined,
    movementPattern: ex.movementPattern,
    equipmentType: ex.equipmentType,
    isPairedDumbbell: ex.equipmentType === "dumbbell" && ex.isPairedDumbbell ? true : undefined,
    isUnilateral: ex.isUnilateral,
  });
}

function mapPlanSessionsToDto(
  sessions: readonly {
    id?: string;
    weekNumber: number;
    sessionLabel: string;
    focusDescription: string;
    sessionFocus?: PlannedSession["sessionFocus"];
    exercises: readonly PlannedSession["exercises"][number][];
  }[],
  muscleMap: Record<string, MuscleActivation>,
): NonNullable<CoachActionRequestDto["activePlan"]>["sessions"] {
  const ordinalByWeek = new Map<number, number>();
  return sessions.slice(0, 28).map((sessionItem) => {
    const weekNumber = clampOptionalInt(sessionItem.weekNumber, 1, 4) ?? 1;
    const ordinal = (ordinalByWeek.get(weekNumber) ?? 0) + 1;
    ordinalByWeek.set(weekNumber, ordinal);
    const id = (sessionItem.id?.trim() || `W${weekNumber}-S${ordinal}`).slice(0, 20);
    return compactObject({
      id,
      weekNumber,
      sessionLabel: sessionItem.sessionLabel.trim().slice(0, 120),
      focusDescription: sessionItem.focusDescription.trim().slice(0, 200),
      sessionFocus: sessionItem.sessionFocus,
      exercises: sessionItem.exercises
        .slice(0, 30)
        .map((ex) => mapPlannedExerciseDto(ex, muscleMap))
        .filter((ex): ex is NonNullable<typeof ex> => ex !== null),
    });
  });
}

function mapActivePlanDto(
  plan: TrainingPlan | undefined,
  completedSessionIds: ReadonlySet<string>,
  isDeloadActive: boolean,
  sessionSelection: SessionSelectionMode,
  muscleMap: Record<string, MuscleActivation>,
  precomputedNextSession?: PlannedSession,
  precomputedWeekNumber?: number,
): CoachActionRequestDto["activePlan"] {
  if (!plan) return null;
  const nextSession =
    sessionSelection === "off_plan"
      ? undefined
      : (precomputedNextSession ??
        plan.getNextSession(completedSessionIds, {
          wrapWhenCompleted: isDeloadActive,
        }));
  const rawWeek =
    precomputedWeekNumber ?? plan.getCurrentWeekNumber(completedSessionIds, nextSession);
  return compactObject({
    createdAt: plan.createdAt.slice(0, 40),
    cycleWeeks: clampOptionalInt(plan.cycleWeeks, 1, 4) ?? 2,
    currentWeekNumber: clampOptionalInt(rawWeek, 1, 4) ?? 1,
    nextUncompletedSessionKey: nextSession ? nextSession.id.slice(0, 20) : undefined,
    sessions: mapPlanSessionsToDto(plan.sessions, muscleMap),
  });
}

function mapPendingProposalDto(
  proposal: CoachingAdvice["trainingPlan"] | null | undefined,
  muscleMap: Record<string, MuscleActivation>,
): CoachActionRequestDto["pendingProposal"] {
  if (!proposal || proposal.sessions.length === 0) return undefined;
  return compactObject({
    cycleWeeks: clampOptionalInt(proposal.cycleWeeks, 1, 4) ?? 2,
    sessions: mapPlanSessionsToDto(proposal.sessions, muscleMap),
  });
}

function deriveWorkoutStatus(session: WorkoutSession | null): string {
  if (!session) return "Not started";
  return session.phase === "post-workout" ? "Completed" : "In progress";
}

export function buildCoachActionRequestDto(
  options: CoachingAdviceRequest,
  learnedMuscleMap?: Record<string, MuscleActivation>,
  now: Date = new Date(),
): CoachActionRequestDto {
  const muscleMap = learnedMuscleMap ?? getLearnedMuscleMap(createExerciseMuscleMapRepository());
  const { phaseSnapshot } = options;
  const { currentSession: session, sessionStartBoundaryMs, progressionBoundaryMs } = phaseSnapshot;
  const intent = resolveCoachingIntent({
    requestedMode: options.mode,
    activePlan: options.activePlan,
  });
  const completedSessionIdSet =
    intent.effectiveMode === "planning"
      ? new Set<string>()
      : phaseSnapshot.effectiveCompletedSessions;
  const completedSessionKeys =
    intent.effectiveMode === "planning" ? [] : Array.from(completedSessionIdSet).slice(0, 28);

  const localDate = isoDateString(now);
  const latestLogTimestampMsByExercise = collectLatestLogTimestampMsByExercise(
    options.exerciseLogs,
    progressionBoundaryMs,
  );
  const priorPrescriptions =
    options.priorPrescriptions ??
    extractPriorPrescriptions(
      new LocalStorageMessageRepository().loadAllSessions().unwrapOr({}),
      phaseSnapshot.currentTrainingDay,
      intent.activePlanForPrompt,
      latestLogTimestampMsByExercise,
      phaseSnapshot.deload.allDeloadWindows,
    );

  const mappedPreviousCycle = mapActivePlanDto(
    intent.previousCycleForAudit,
    phaseSnapshot.effectiveCompletedSessions,
    false,
    "default",
    muscleMap,
    undefined,
    phaseSnapshot.basePlan ? phaseSnapshot.currentWeekNumber : 1,
  );

  const rawPendingProposal =
    intent.effectiveMode === "execution"
      ? (options.pendingProposal ??
        findLatestPendingPlanProposal(options.previousMessages, options.activePlan?.createdAt))
      : null;

  const activeMetadataMap = collectActiveInstanceMetadata(
    phaseSnapshot.activeWorkout,
    options.activePlan,
  );

  return compactObject({
    action: "coach" as const,
    clientRequestId: options.clientRequestId,
    mode: intent.effectiveMode,
    muscleGroups: Array.from(VALID_MUSCLE_GROUPS),
    locale: options.locale?.trim().slice(0, 32) || "en-US",
    localDate,
    nowIso: now.toISOString(),
    workoutPhase: session?.phase ?? "planning",
    workoutStatus: deriveWorkoutStatus(session),
    sessionStartBoundaryMs,
    sessionSelection: phaseSnapshot.sessionSelection,
    daysSinceLastLog:
      phaseSnapshot.daysSinceLastLog != null
        ? clampOptionalInt(phaseSnapshot.daysSinceLastLog, 0, 3650)
        : undefined,
    question: options.question?.slice(0, 2000),
    userProfile: mapUserProfileDto(options.userProfile),
    insights: mapInsightsDto(
      options.insights,
      muscleMap,
      options.exerciseLogs,
      progressionBoundaryMs,
      options.userProfile.fitnessGoal?.[0],
      priorPrescriptions,
      now,
      activeMetadataMap,
    ),
    recentLogs: mapRecentLogsDto(options.exerciseLogs, now),
    trainingSummaries: mapTrainingSummariesDto(options.trainingSummaries),
    previousMessages: mapPreviousMessagesDto(options.previousMessages, intent.effectiveMode),
    events: options.events?.length
      ? options.events.slice(-50).map((e) => ({
          type: e.type.slice(0, 60),
          dates: e.dates.slice(0, 60),
        }))
      : undefined,
    activePlan: mapActivePlanDto(
      intent.activePlanForPrompt,
      completedSessionIdSet,
      phaseSnapshot.deload.isActive,
      phaseSnapshot.sessionSelection,
      muscleMap,
      intent.effectiveMode === "planning" ? undefined : phaseSnapshot.todayTargetSession,
      intent.effectiveMode === "planning"
        ? 1
        : phaseSnapshot.basePlan
          ? phaseSnapshot.currentWeekNumber
          : undefined,
    ),
    pendingProposal: mapPendingProposalDto(rawPendingProposal, muscleMap),
    previousCycle: mappedPreviousCycle
      ? {
          ...mappedPreviousCycle,
          completedCount: clampNumber(phaseSnapshot.effectiveCompletedSessions.size, 0, 28),
        }
      : undefined,
    completedSessionKeys,
  });
}

export function getTodayLogsCount(session: WorkoutSession | null): number {
  return session?.logs.length ?? 0;
}

function persistLearnedMuscleGroups(advice: CoachingAdvice): void {
  const exercisesToLearn = [
    ...(advice.recommendedWorkout ?? []),
    ...(advice.trainingPlan?.sessions.flatMap((s) => s.exercises) ?? []),
  ];
  if (exercisesToLearn.length === 0) return;

  try {
    learnFromCoachingAdvice(exercisesToLearn, createExerciseMuscleMapRepository());
  } catch (e) {
    Sentry.captureException(e, {
      tags: { scope: "ai-service", feature: "learn-from-response" },
    });
  }
}

function extractEntitlementFromErrorBody(body: unknown): Entitlement | null {
  if (!body || typeof body !== "object") return null;
  return parseEntitlement((body as { entitlement?: unknown }).entitlement);
}

function mapCoachRequestError(
  error: unknown,
  effectiveMode: CoachingMode,
  onEntitlementUpdate?: (entitlement: Entitlement) => void,
): CoachingAdviceError {
  const isTerminalHttpError =
    error instanceof AiEdgeHttpError &&
    (error.status === 400 || error.status === 413 || error.status === 500 || error.status === 502);

  if (error instanceof AiEdgeHttpError) {
    if (error.status === 401) {
      return "unauthorized";
    }
    if (error.status === 402 || error.status === 429) {
      const updated = extractEntitlementFromErrorBody(error.body);
      if (updated) onEntitlementUpdate?.(updated);
      return error.status === 402 ? "payment-required" : "rate-limit-exceeded";
    }
  }
  console.error("AI request failed:", error);
  Sentry.captureException(error, {
    tags: { scope: "ai-service", feature: "ask-ai-request" },
    extra: {
      mode: effectiveMode,
      status: error instanceof AiEdgeHttpError ? error.status : undefined,
    },
  });
  return isTerminalHttpError ? "coaching-request-server-error" : "coaching-request-failed";
}

function normalizeParsedAdvice(rawAdvice: z.infer<typeof coachAdviceSchema>): CoachingAdvice {
  return {
    ...rawAdvice,
    suggestedFollowUps: sanitizeSuggestedFollowUps(rawAdvice.suggestedFollowUps),
  };
}

class ProcessingInProgressError extends Error {
  constructor() {
    super("Request is still processing");
    this.name = "ProcessingInProgressError";
  }
}

export function requestCoachingAdvice(
  options: CoachingAdviceRequest,
): ResultAsync<CoachingAdviceResult, CoachingAdviceError> {
  if (!options.accessToken) return errAsync("unauthorized");
  const accessToken = options.accessToken;

  const dto = buildCoachActionRequestDto({
    ...options,
    clientRequestId: options.clientRequestId ?? crypto.randomUUID(),
  });
  const hasQuestion = Boolean(dto.question?.trim());
  const isExtendedExecutionTimeout =
    options.previousMessages.length === 0 || dto.workoutPhase === "planning";
  const clientTimeoutMs =
    dto.mode === "planning" || hasQuestion ? 85_000 : isExtendedExecutionTimeout ? 65_000 : 48_000;

  return ResultAsync.fromPromise(
    postAiCoachStream<unknown>({
      accessToken,
      body: dto,
      timeoutMs: clientTimeoutMs,
      onPreview: options.onStreamPreview,
    }).then((payload): CoachingAdviceResult => {
      const parsed = coachEndpointResponseSchema.parse(payload);
      if (!("advice" in parsed)) {
        throw new ProcessingInProgressError();
      }
      const entitlement = parseEntitlement(parsed.entitlement) ?? undefined;
      return {
        advice: normalizeParsedAdvice(parsed.advice),
        ...(entitlement ? { entitlement } : {}),
      };
    }),
    (error): CoachingAdviceError => {
      if (error instanceof ProcessingInProgressError) {
        return "coaching-request-failed";
      }
      if (error instanceof z.ZodError) {
        return "generate-content-stream-failed";
      }
      return mapCoachRequestError(error, dto.mode, options.onEntitlementUpdate);
    },
  ).andTee((result) => {
    persistLearnedMuscleGroups(result.advice);
    if (result.entitlement) {
      options.onEntitlementUpdate?.(result.entitlement);
    }
  });
}

export function recoverCoachingAdvice(
  clientRequestId: string,
  accessToken: string | undefined,
): ResultAsync<RecoverCoachingAdviceResult, RecoverCoachingAdviceError> {
  if (!accessToken) return errAsync("unauthorized");

  return ResultAsync.fromPromise(
    postAiEdgeFunction<unknown>({
      accessToken,
      body: { action: "recover", clientRequestId },
      timeoutMs: 15_000,
    }).then((payload): RecoverCoachingAdviceResult => {
      const parsed = recoverEndpointResponseSchema.parse(payload);
      if (parsed.status === "processing") {
        return { status: "processing" };
      }
      const entitlement = parseEntitlement(parsed.entitlement) ?? undefined;
      return {
        status: "completed",
        advice: normalizeParsedAdvice(parsed.advice),
        ...(entitlement ? { entitlement } : {}),
      };
    }),
    (error): RecoverCoachingAdviceError => {
      if (error instanceof z.ZodError) {
        return "generate-content-stream-failed";
      }
      if (error instanceof AiEdgeHttpError) {
        if (error.status === 404) return "not-found";
        if (error.status === 502) return "server-failed";
      }
      return mapCoachRequestError(error, "execution");
    },
  ).andTee((result) => {
    if (result.status === "completed") {
      persistLearnedMuscleGroups(result.advice);
    }
  });
}
