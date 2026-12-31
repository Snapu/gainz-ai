import { z } from "zod";
import {
  CANONICAL_MUSCLE_GROUPS,
  EQUIPMENT_STATIONS,
  type EquipmentStation,
  EXERCISE_MOVEMENT_PATTERNS,
  type ExerciseMovementPattern,
  hasValidTargetMetricValue,
  LOAD_TYPES,
  type LoadType,
  MAX_FOCUS_MUSCLES,
  MAX_MAINTAIN_MUSCLES,
  normalizeStructuredExerciseFields,
  SESSION_FOCUS_TYPES,
  type SessionFocusType,
  splitCanonicalMusclePriorities,
  TARGET_METRICS,
  type TargetMetric,
} from "../_shared/planMath.ts";

export { hasValidTargetMetricValue };

export type CoachingMode = "planning" | "execution";
export type WorkoutPhase = "planning" | "mid-workout" | "post-workout";
export type DeloadStatus = "active" | "completed" | "canceled" | "none";
export type PrescriptionMode = "standard" | "pain_modified" | "user_override";
export type SessionSelectionMode = "default" | "swapped" | "off_plan";
export const RESPONSE_SCOPES = ["qa_only", "today_workout", "multi_week_plan"] as const;
export type CoachResponseScope = (typeof RESPONSE_SCOPES)[number];

export interface SuggestedFollowUp {
  label: string;
  prompt: string;
}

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
  isMetabolicProtocol?: boolean;
  notes?: string;
  supersetId?: string;
  primaryMuscle?: string;
  secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
  movementPattern?: ExerciseMovementPattern;
  equipmentType?: EquipmentStation;
  isPairedDumbbell?: boolean;
  isUnilateral?: boolean;
  prescriptionMode?: PrescriptionMode;
}

export interface PlannedSession {
  id?: string;
  weekNumber: number;
  sessionLabel: string;
  focusDescription: string;
  sessionFocus?: SessionFocusType;
  exercises: PlannedExercise[];
}

/** Deterministic weekday-independent session slot identity (`W{week}-S{ordinal}`). */
export function resolveSessionSlotId(
  session: { id?: string; weekNumber: number },
  ordinalInWeek: number,
): string {
  return session.id && session.id.trim().length > 0
    ? session.id.trim()
    : `W${session.weekNumber}-S${ordinalInWeek}`;
}

export function withSessionOrdinals<T extends { weekNumber: number }>(
  sessions: readonly T[],
): Array<{ session: T; ordinal: number }> {
  const ordinalByWeek = new Map<number, number>();
  return sessions.map((session) => {
    const ordinal = (ordinalByWeek.get(session.weekNumber) ?? 0) + 1;
    ordinalByWeek.set(session.weekNumber, ordinal);
    return { session, ordinal };
  });
}

export interface DeloadProposal {
  reason: string;
}

export interface CoachingAdvice {
  responseScope?: CoachResponseScope;
  scratchpad?: string;
  coachMessage: string;
  deloadProposal?: DeloadProposal;
  deloadAdjusted?: boolean;
  suggestedFollowUps?: SuggestedFollowUp[];
  recommendedWorkout?: PlannedExercise[];
  trainingPlan?: {
    cycleWeeks: number;
    sessions: PlannedSession[];
  };
}

export interface ExerciseCleanupResult {
  classifications: Array<{
    exerciseName: string;
    primaryMuscle: string;
    secondaryMuscles?: Array<{ muscleGroup: string; contribution?: number }>;
    equipmentType: EquipmentStation;
    movementPattern: ExerciseMovementPattern;
    isPairedDumbbell?: boolean;
    confidence: number;
  }>;
}

const muscleGroupItemSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_ -]{2,40}$/);

const canonicalMuscleGroupSchema = z.enum(CANONICAL_MUSCLE_GROUPS);

const musclePrioritiesDtoSchema = z
  .partialRecord(canonicalMuscleGroupSchema, z.enum(["focus", "maintain"]))
  .refine((obj) => {
    const { focus, maintain } = splitCanonicalMusclePriorities(obj);
    return focus.length <= MAX_FOCUS_MUSCLES && maintain.length <= MAX_MAINTAIN_MUSCLES;
  }, `Muscle priorities exceed focus (${MAX_FOCUS_MUSCLES}) or maintain (${MAX_MAINTAIN_MUSCLES}) cap`);

const fitnessGoalSchema = z.enum([
  "build_muscle",
  "lose_fat",
  "improve_endurance",
  "increase_mobility",
  "general_fitness",
]);

function hasForbiddenEquipmentChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (value[i] === "," || code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

const equipmentOptionSchema = z
  .string()
  .trim()
  .min(2)
  .max(50)
  .refine((val) => !hasForbiddenEquipmentChars(val), "Invalid equipment characters");

const loadWindowSeriesSchema = z.object({
  weekMinus3: z.number().finite(),
  weekMinus2: z.number().finite(),
  weekMinus1: z.number().finite(),
  current: z.number().finite(),
  prior3WeekAvg: z.number().finite(),
  ratioVsPriorAvg: z.number().finite().nullable(),
});

const muscleGroupInsightDtoSchema = z.object({
  sets: z.number().finite(),
  directSets: z.number().finite(),
  landmark: z.enum(["detraining", "below_MEV", "at_MEV", "at_MAV", "approaching_MRV", "above_MRV"]),
  frequencyPerWeek: z.number().finite(),
  hoursSinceLastTrained: z.number().finite().nullable(),
  recoveryReady: z.boolean(),
  trendStatus: z.enum(["improving", "plateau", "dropping", "stable"]).optional(),
  isTrendOverridden: z.boolean().optional(),
});

const exerciseProgressionDtoSchema = z.object({
  action: z.enum(["increase_load", "push_reps", "hold", "reduce_load", "swap", "deload"]),
  reasonCode: z.enum([
    "all_sets_at_ceiling",
    "working_within_range",
    "rpe_too_high_for_jump",
    "floor_breach_hold",
    "floor_breach_reduce",
    "severe_fatigue_drop_reduce",
    "plateau_swap",
    "active_deload",
    "post_deload_reentry",
  ]),
  lastWeightKg: z.number().finite().min(0).max(1000),
  lastReps: z.array(z.number().int().min(0).max(200)).max(20),
  lastMaxRpe: z.number().finite().min(1).max(10).optional(),
  targetRepMin: z.number().int().min(1).max(100),
  targetRepMax: z.number().int().min(1).max(100),
  targetRpe: z.number().finite().min(5).max(10),
  stepKg: z.number().finite().min(0).max(50),
  prescribedWeightKg: z.number().finite().min(0).max(1000),
  allowWeightIncrease: z.boolean(),
  isIsolation: z.boolean(),
  adherence: z.object({
    status: z.enum([
      "exceeded",
      "met",
      "missed_reps",
      "missed_floor",
      "weight_adjusted",
      "no_prior_target",
    ]),
    prescribedWeightKg: z.number().finite().min(0).max(1000).optional(),
    prescribedRepsMin: z.number().int().min(1).max(100).optional(),
    prescribedRepsMax: z.number().int().min(1).max(100).optional(),
  }),
});

const exerciseE1rmDtoSchema = z.object({
  e1rm: z.number().finite(),
  trend: z.array(z.number().finite()).max(20),
  trendDates: z.array(z.string().max(40)).max(20),
  plateau: z.boolean(),
  bestRPE: z.number().finite().optional(),
  rpeOverloadReady: z.boolean(),
  targetWeightHyp: z.object({ low: z.number().finite(), high: z.number().finite() }).nullable(),
  targetWeightStr: z.object({ low: z.number().finite(), high: z.number().finite() }).nullable(),
  swapRecommended: z.boolean(),
  primaryMuscle: z.string().max(40).optional(),
  progressionIncrementKg: z.number().finite().min(0).max(50),
  progression: exerciseProgressionDtoSchema.optional(),
});

const plannedExerciseDtoSchema = z.object({
  exerciseName: z.string().trim().min(1).max(120),
  targetSets: z.number().int().min(1).max(20),
  targetMetric: z.enum(TARGET_METRICS).optional(),
  targetRepsMin: z.number().int().min(1).max(100).optional(),
  targetRepsMax: z.number().int().min(1).max(100).optional(),
  targetDurationSeconds: z.number().int().min(1).max(14400).optional(),
  targetDistanceMeters: z.number().int().min(1).max(100000).optional(),
  loadType: z.enum(LOAD_TYPES).optional(),
  targetWeightKg: z.number().finite().min(0).max(2000).optional(),
  targetRpe: z.number().min(1).max(10).optional(),
  restSeconds: z.number().int().min(0).max(600).optional(),
  notes: z.string().max(300).optional(),
  supersetId: z.string().max(20).optional(),
  isMetabolicProtocol: z.boolean().optional(),
  primaryMuscle: z.string().max(40).optional(),
  secondaryMuscles: z
    .array(
      z.object({
        muscleGroup: muscleGroupItemSchema,
        contribution: z.number().finite().min(0).max(1).optional(),
      }),
    )
    .max(6)
    .optional(),
  movementPattern: z.enum(EXERCISE_MOVEMENT_PATTERNS).optional(),
  equipmentType: z.enum(EQUIPMENT_STATIONS).optional(),
  isPairedDumbbell: z.boolean().optional(),
  isUnilateral: z.boolean().optional(),
});

const plannedSessionDtoSchema = z.object({
  id: z.string().trim().min(1).max(20).optional(),
  weekNumber: z.number().int().min(1).max(4),
  sessionLabel: z.string().max(120),
  focusDescription: z.string().max(200),
  sessionFocus: z.enum(SESSION_FOCUS_TYPES).optional(),
  exercises: z.array(plannedExerciseDtoSchema).max(30),
});

const trainingSummaryExerciseDtoSchema = z.object({
  exerciseName: z.string().trim().min(1).max(120),
  sets: z.number().int().min(0).max(10000),
  totalReps: z.number().finite().optional(),
  maxWeight: z.number().finite().optional(),
  totalVolume: z.number().finite().optional(),
});

const monthlyTrainingSummaryDtoSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  workoutDays: z.number().int().min(0).max(31),
  exercises: z.array(trainingSummaryExerciseDtoSchema).max(20),
});

const trainingPlanDtoSchema = z.object({
  createdAt: z.string().max(40),
  cycleWeeks: z.number().int().min(1).max(4),
  currentWeekNumber: z.number().int().min(1).max(4),
  nextUncompletedSessionKey: z.string().max(20).optional(),
  sessions: z.array(plannedSessionDtoSchema).max(28),
});

const pendingProposalDtoSchema = z.object({
  cycleWeeks: z.number().int().min(1).max(4),
  sessions: z.array(plannedSessionDtoSchema).min(1).max(28),
});

const previousCycleDtoSchema = trainingPlanDtoSchema.extend({
  completedCount: z.number().int().min(0).max(28),
});

const uuidV4Schema = z.uuid({ version: "v4" });

export const coachActionRequestDtoSchema = z.object({
  action: z.literal("coach"),
  clientRequestId: uuidV4Schema.optional(),
  mode: z.enum(["planning", "execution"]),
  muscleGroups: z.array(muscleGroupItemSchema).min(1).max(50),
  locale: z.string().trim().min(1).max(32),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nowIso: z.string().min(1).max(40),
  workoutPhase: z.enum(["planning", "mid-workout", "post-workout"]),
  workoutStatus: z.string().trim().min(1).max(40),
  sessionStartBoundaryMs: z.number().finite().nonnegative(),
  sessionSelection: z.enum(["default", "swapped", "off_plan"]).optional(),
  daysSinceLastLog: z.number().int().min(0).max(3650).optional(),
  question: z.string().max(2000).optional(),
  userProfile: z.object({
    age: z.number().finite().min(0).max(120).optional(),
    heightCm: z.number().finite().min(50).max(300).optional(),
    weightKg: z.number().finite().min(20).max(400).optional(),
    fitnessGoal: z.array(fitnessGoalSchema).max(10).optional(),
    fitnessLevel: z.enum(["beginner", "intermediate", "advanced"]).optional(),
    workoutDaysPerWeek: z.number().finite().min(1).max(7).optional(),
    workoutDurationMinutes: z.number().finite().min(5).max(300).optional(),
    workoutLocation: z.enum(["gym", "home", "both"]).optional(),
    equipmentAccess: z.array(equipmentOptionSchema).max(30).optional(),
    musclePriorities: musclePrioritiesDtoSchema.optional(),
    freeUserInput: z.string().max(2000).optional(),
  }),
  insights: z.object({
    acwr: z.number().finite().nullable(),
    deloadStatus: z.enum(["active", "completed", "canceled", "none"]),
    deloadEndsAt: z.string().max(40).nullable(),
    deloadTimeRemainingMs: z.number().finite().nullable(),
    deloadTriggerSnapshot: z
      .object({
        triggeredBy: z.array(z.string().max(60)).max(20),
        riskScore: z.number().finite(),
      })
      .nullable(),
    isInPostDeloadReentry: z.boolean().optional(),
    daysSinceDeloadEnd: z.number().int().min(0).max(3650).optional(),
    fatigue: z.object({
      shouldDeload: z.boolean(),
      reason: z.string().max(200).optional(),
      hasSufficientHistory: z.boolean(),
      decliningExercises: z.number().int().min(0).max(500),
      riskScore: z.number().finite().min(0).max(100),
      activeWeeks: z.number().int().min(0).max(100).optional(),
      proactiveDeloadDue: z.boolean().optional(),
      loadWindow: z.object({
        sets: loadWindowSeriesSchema,
        tonnage: loadWindowSeriesSchema,
      }),
    }),
    muscleGroups: z
      .record(z.string().max(40), muscleGroupInsightDtoSchema)
      .refine((obj) => Object.keys(obj).length <= 25, "Too many muscle groups"),
    e1rm: z
      .record(z.string().max(120), exerciseE1rmDtoSchema)
      .refine((obj) => Object.keys(obj).length <= 200, "Too many e1rm entries"),
  }),
  recentLogs: z
    .array(
      z.object({
        exerciseName: z.string().trim().min(1).max(120),
        reps: z.number().finite().optional(),
        weight: z.number().finite().optional(),
        distance: z.number().finite().optional(),
        duration: z.number().finite().optional(),
        rpe: z.number().finite().optional(),
        loggedAt: z.string().max(40),
        localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        isDeload: z.boolean().optional(),
      }),
    )
    .max(500),
  trainingSummaries: z.array(monthlyTrainingSummaryDtoSchema).max(12),
  previousMessages: z
    .array(
      z.object({
        role: z.enum(["user", "coach"]),
        content: z.string().max(8000),
        timestamp: z.string().max(40),
      }),
    )
    .max(40),
  events: z
    .array(
      z.object({
        type: z.string().max(60),
        dates: z.array(z.string().max(20)).max(60),
      }),
    )
    .max(50)
    .optional(),
  activePlan: trainingPlanDtoSchema.nullable().optional(),
  pendingProposal: pendingProposalDtoSchema.nullable().optional(),
  previousCycle: previousCycleDtoSchema.nullable().optional(),
  completedSessionKeys: z.array(z.string().max(20)).max(28).optional(),
});

export const classifyActionRequestDtoSchema = z.object({
  action: z.literal("classify"),
  exerciseNames: z.array(z.string().trim().min(1).max(120)).min(0).max(30),
  muscleGroups: z.array(muscleGroupItemSchema).min(1).max(50),
});

export const recoverActionRequestDtoSchema = z.object({
  action: z.literal("recover"),
  clientRequestId: uuidV4Schema,
});

export const aiCoachRequestDtoSchema = z.discriminatedUnion("action", [
  coachActionRequestDtoSchema,
  classifyActionRequestDtoSchema,
  recoverActionRequestDtoSchema,
]);

export type CoachActionRequestDto = z.infer<typeof coachActionRequestDtoSchema>;
export type ClassifyActionRequestDto = z.infer<typeof classifyActionRequestDtoSchema>;
export type RecoverActionRequestDto = z.infer<typeof recoverActionRequestDtoSchema>;
export type AiCoachRequestDto = z.infer<typeof aiCoachRequestDtoSchema>;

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

function createMuscleGroupProperty(
  muscleGroupsList: string[],
  description: string,
): Record<string, unknown> {
  if (muscleGroupsList.length > 0) {
    return {
      type: "string",
      enum: muscleGroupsList,
      description: `${description} Must be one of: ${muscleGroupsList.join(", ")}.`,
    };
  }
  return {
    type: "string",
    description,
  };
}

function buildExerciseProperties(muscleGroupsList: string[]): Record<string, unknown> {
  const muscleProp = createMuscleGroupProperty(
    muscleGroupsList,
    "Primary muscle group this exercise targets.",
  );
  const secondaryMuscleProp = createMuscleGroupProperty(
    muscleGroupsList,
    "Secondary muscle group activated by this exercise.",
  );

  return {
    exerciseName: { type: "string" },
    primaryMuscle: muscleProp,
    secondaryMuscles: {
      type: "array",
      description:
        "Optional secondary muscle groups this exercise also activates, with their fractional contribution (0.0–1.0).",
      items: {
        type: "object",
        properties: {
          muscleGroup: secondaryMuscleProp,
          contribution: {
            type: "number",
            description:
              "Fraction of a set credited to this muscle (0.0–1.0). Omit to default to 0.5.",
          },
        },
        required: ["muscleGroup"],
      },
    },
    movementPattern: {
      type: "string",
      enum: [...EXERCISE_MOVEMENT_PATTERNS],
      description:
        "Canonical biomechanical movement pattern: compound_push, compound_pull, compound_squat, compound_hinge, isolation, core, mobility_stretch, or cardio.",
    },
    equipmentType: {
      type: "string",
      enum: [...EQUIPMENT_STATIONS],
      description:
        "Primary equipment station: barbell, dumbbell, cable, machine, bodyweight, or other.",
    },
    isPairedDumbbell: {
      type: "boolean",
      description:
        "Set true ONLY when equipmentType is 'dumbbell' and the athlete holds TWO dumbbells simultaneously (e.g. Dumbbell Incline Press, Lateral Raises, Bulgarian Split Squat with Dumbbells). Omit or set false for single-dumbbell lifts (Goblet Squat, Single-Arm Row, Pullover) and all non-dumbbell exercises.",
    },
    isUnilateral: {
      type: "boolean",
      description:
        "Set true ONLY for single-arm or single-leg exercises performed one side at a time (e.g. Bulgarian Split Squat, Single-Arm Row).",
    },
    targetSets: { type: "integer", description: "Number of sets (1–20)." },
    targetMetric: {
      type: "string",
      enum: [...TARGET_METRICS],
      description:
        "Canonical measurement unit for this exercise: 'reps' (populate targetRepsMin & targetRepsMax), 'duration' (populate targetDurationSeconds — isometric holds, planks, stretches, timed cardio), or 'distance' (populate targetDistanceMeters — running, rowing, carries).",
    },
    targetRepsMin: {
      type: "integer",
      description:
        "Minimum target repetitions per set (1–100, e.g. 6 for a 6–10 rep range, or 5 for fixed 5 reps). Set ONLY when targetMetric is 'reps'; omit otherwise.",
    },
    targetRepsMax: {
      type: "integer",
      description:
        "Maximum target repetitions per set (1–100, >= targetRepsMin; equal to targetRepsMin for fixed rep targets like 5). Set ONLY when targetMetric is 'reps'; omit otherwise.",
    },
    targetDurationSeconds: {
      type: "integer",
      description:
        "Target duration in seconds (1–14400s, e.g. 30, 60). Set ONLY when targetMetric is 'duration'; omit otherwise.",
    },
    targetDistanceMeters: {
      type: "integer",
      description:
        "Target distance in meters (1–100000m, e.g. 40, 500, 1000). Set ONLY when targetMetric is 'distance'; omit otherwise.",
    },
    loadType: {
      type: "string",
      enum: [...LOAD_TYPES],
      description:
        "Canonical load classification: 'external' (barbell, dumbbell, cable, machine — total combined kg for paired dumbbells; NEVER use for counterweight-assisted machines), 'bodyweight' (pure bodyweight resistance including Pull-Ups, Push-Ups, Dips, and unweighted isometric holds like Plank, Wall Sit, L-Sit, Dead Hang — omit targetWeightKg), 'weighted_bodyweight' (bodyweight + added external kg in targetWeightKg), or 'none' (unloaded stretches, mobility drills, and unweighted ergometer cardio like Rowing/Running — omit targetWeightKg).",
    },
    targetWeightKg: {
      type: "number",
      description:
        "Positive weight in kilograms (e.g. 64 or 12.5). Required for 'weighted_bodyweight' (added external kg only) and 'external' (total combined kg of both dumbbells when isPairedDumbbell is true; omit only for brand-new external exercises with zero history). MUST be omitted for 'bodyweight' and 'none'.",
    },
    targetRpe: {
      type: "number",
      description:
        "Target RPE (Rate of Perceived Exertion) from 6.0 to 10.0 (e.g. 8.5). Prescribe for all lifting/resistance exercises (8.0-9.0 for hypertrophy, 8.5-9.5 for strength, 6.0-6.5 for deload).",
    },
    restSeconds: {
      type: "integer",
      description:
        "Recommended rest in seconds (0–600). Straight sets: 180–300 strength (1–5 reps), 120–180 compound hypertrophy (6–15 reps), 60–120 isolation hypertrophy (6–15 reps) & isometric holds, 90–150 high-rep compound (16–20 reps), 60–120 high-rep isolation/endurance (16+ reps). When supersetId is set, specify the symmetric intra-pair pause AFTER THIS EXERCISE before switching to its superset partner: 60–90 compound hypertrophy, 75–120 compound strength, 35–60 isolation.",
    },
    supersetId: {
      type: "string",
      description:
        "Optional. Assign the same identifier (e.g. 'A', 'B') to exactly 2 exercises with identical targetSets performed together as an Antagonist Paired Set (APS).",
    },
    isMetabolicProtocol: {
      type: "boolean",
      description:
        "Set to true for drop-sets, myo-reps, or rest-pause sets to bypass strict rest periods.",
    },
    prescriptionMode: {
      type: "string",
      enum: ["standard", "pain_modified", "user_override"],
      description:
        "Intent classification for recommendedWorkout: 'standard' (default — follow exact system NEXT:/DELOAD_TARGET: numbers), 'pain_modified' (lower load/sets/RPE for acute joint/tendon pain or discomfort), 'user_override' (athlete explicitly requested custom sets or weight).",
    },
    notes: {
      type: "string",
      description:
        "Advanced execution cue, tempo (e.g. '3s eccentric pause'), or anatomical focus (e.g. 'Bias long head'). Omit if nothing special.",
    },
  };
}

export function createCoachingAdviceJsonSchema(
  muscleGroupsList: string[],
  mode: CoachingMode = "execution",
  allowPlanUpdate = false,
  allowDeloadProposal = false,
  requireTrainingPlan = false,
): Record<string, unknown> {
  const exerciseProps = buildExerciseProperties(muscleGroupsList);
  const exercisePropertyOrdering = Object.keys(exerciseProps);

  const recommendedExerciseSchema = {
    type: "object",
    properties: exerciseProps,
    propertyOrdering: exercisePropertyOrdering,
    required: [
      "exerciseName",
      "primaryMuscle",
      "movementPattern",
      "equipmentType",
      "targetSets",
      "targetMetric",
      "loadType",
      "restSeconds",
    ],
  };

  const plannedExerciseSchema = {
    type: "object",
    properties: exerciseProps,
    propertyOrdering: exercisePropertyOrdering,
    required: [
      "exerciseName",
      "primaryMuscle",
      "movementPattern",
      "equipmentType",
      "targetSets",
      "targetMetric",
      "loadType",
    ],
  };

  const trainingPlanSchema = {
    type: "object",
    description: "A 2-week training program generated by the AI.",
    properties: {
      cycleWeeks: {
        type: "integer",
        description: "Duration of the mesocycle in weeks (1–4, typically 2).",
      },
      sessions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            weekNumber: {
              type: "integer",
              description: "Week number (1–4, typically 1 or 2).",
            },
            sessionLabel: {
              type: "string",
              description:
                "Short localized session title WITHOUT any week prefix (e.g., 'Unit A — Push Focus', NEVER 'Week 1 — Unit A' or 'Woche 1 — Einheit 1'). The UI renders weekNumber separately.",
            },
            focusDescription: { type: "string" },
            sessionFocus: {
              type: "string",
              enum: [...SESSION_FOCUS_TYPES],
              description:
                "Canonical anatomical focus of this session: upper, lower, full_body, or cardio_mobility.",
            },
            exercises: {
              type: "array",
              items: plannedExerciseSchema,
            },
          },
          required: ["weekNumber", "sessionLabel", "focusDescription", "sessionFocus", "exercises"],
        },
      },
    },
    required: ["cycleWeeks", "sessions"],
  };

  const suggestedFollowUpsSchema = {
    type: "array",
    description:
      mode === "planning" || !allowPlanUpdate
        ? "2 to 4 context-aware follow-up questions or adjustments the athlete might want to ask next."
        : "Include 2 to 4 context-aware follow-up questions only when proposing new workout changes or advice; omit during quick conversational reactions.",
    items: {
      type: "object",
      properties: {
        label: {
          type: "string",
          description:
            "Concise 2-4 word chip label for mobile UI (e.g., 'Swap Leg Press', 'Warmup Sets', 'Condense to 30m').",
        },
        prompt: {
          type: "string",
          description:
            "Realistic, actionable question written strictly from the user's first-person perspective ('Can I...', 'Swap X for Y') that directly relates to the prescribed exercises, weights, or advice.",
        },
      },
      required: ["label", "prompt"],
    },
  };

  const forceExecutionPlan = mode === "execution" && allowPlanUpdate && requireTrainingPlan;

  const properties: Record<string, unknown> = {
    ...(mode === "execution" && allowPlanUpdate
      ? {
          responseScope: {
            type: "string",
            enum: [...RESPONSE_SCOPES],
            description:
              "Select FIRST before generating the rest of the JSON: 'multi_week_plan' when creating, editing, swapping exercises across weeks/sessions, or confirming a previously offered plan change (MUST emit complete 'trainingPlan' and OMIT 'recommendedWorkout'); 'today_workout' for today's single session or acute today-only tweaks (emit 'recommendedWorkout', OMIT 'trainingPlan'); 'qa_only' for pure Q&A (OMIT both).",
          },
        }
      : {}),
    coachMessage: {
      type: "string",
      description:
        mode === "planning" || allowPlanUpdate
          ? "The empathetic, motivating, and analytical message from the coach. Max 2-3 short paragraphs. NEVER claim that the multi-week training plan or mesocycle has been updated unless you emitted the complete 'trainingPlan' object in this same JSON response."
          : "The empathetic, motivating, and analytical message from the coach. Max 2-3 short paragraphs.",
    },
    // Placed intentionally AFTER coachMessage so the athlete-facing rationale stays concise (2-3 lines) without leaking planning bloat ahead of the answer.
    scratchpad: {
      type: "string",
      description:
        "Brief 2-3 line rationale summarizing the key training adjustments and data signals for the athlete.",
    },
    ...(allowDeloadProposal
      ? {
          deloadProposal: {
            type: "object",
            description:
              "Optional user-authorized 7-day deload recommendation card. Include ONLY in execution mode when deload.status !== 'active' and systemic fatigue, overreaching, a prolonged training block (proactiveDue=true), or an explicit athlete deload request warrants a deload week. Never use for acute illness (prescribe rest day instead) or localized joint injury (use pain_modified instead). Never activates automatically — the athlete confirms with 1 tap.",
            properties: {
              reason: {
                type: "string",
                description:
                  "One concise localized sentence explaining why a 7-day deload week is recommended right now.",
              },
            },
            required: ["reason"],
          },
        }
      : {}),
    suggestedFollowUps: suggestedFollowUpsSchema,
    ...(forceExecutionPlan
      ? {}
      : {
          recommendedWorkout: {
            type: "array",
            description:
              mode === "planning"
                ? "Today's first workout session from the generated training plan. Output an empty array [] ONLY if sickness, injury, or severe fatigue requires a rest day today."
                : allowPlanUpdate
                  ? "Recommended exercises for today's single workout ONLY. Emit when prescribing today's session or making an acute today-only tweak. OMIT when 'responseScope' is 'multi_week_plan' or 'qa_only', or whenever emitting 'trainingPlan'."
                  : "Recommended exercises for today's workout. Emit when prescribing today's session OR when adjusting today's prescription. OMIT during purely informational Q&A that needs no workout adjustment.",
            items: recommendedExerciseSchema,
          },
        }),
  };

  const required: string[] = ["coachMessage"];
  if (mode === "planning") {
    required.push("suggestedFollowUps", "recommendedWorkout", "trainingPlan");
    properties.trainingPlan = trainingPlanSchema;
  } else if (allowPlanUpdate) {
    required.unshift("responseScope");
    if (forceExecutionPlan) {
      required.push("trainingPlan");
    }
    properties.trainingPlan = {
      ...trainingPlanSchema,
      description:
        "Include when 'responseScope' is 'multi_week_plan' (creating, critiquing, adjusting, swapping across weeks/sessions, or confirming a previously offered plan update; OMIT recommendedWorkout). For acute today-only tweaks (e.g. short on time today, equipment busy, minor pain today), set responseScope='today_workout', OMIT trainingPlan, and emit ONLY recommendedWorkout. When changing an existing plan, output the COMPLETE updated plan with ALL sessions of every week (unchanged sessions included).",
    };
  }

  const orderingTemplate =
    mode === "planning"
      ? ["trainingPlan", "recommendedWorkout", "coachMessage", "scratchpad", "suggestedFollowUps"]
      : allowPlanUpdate
        ? [
            "responseScope",
            "trainingPlan",
            "coachMessage",
            "scratchpad",
            "deloadProposal",
            "suggestedFollowUps",
            "recommendedWorkout",
          ]
        : [
            "coachMessage",
            "scratchpad",
            "deloadProposal",
            "suggestedFollowUps",
            "recommendedWorkout",
          ];

  const propertyOrdering = orderingTemplate.filter((key) => key in properties);
  const orderedProperties: Record<string, unknown> = {};
  for (const key of propertyOrdering) {
    orderedProperties[key] = properties[key];
  }
  for (const key of Object.keys(properties)) {
    if (!(key in orderedProperties)) {
      orderedProperties[key] = properties[key];
    }
  }

  return {
    type: "object",
    properties: orderedProperties,
    propertyOrdering,
    required,
  };
}

const SIMPLE_JSON_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

const HEX_4_REGEX = /^[0-9a-fA-F]{4}$/;

function skipWhitespace(input: string, index: number): number {
  let i = index;
  while (i < input.length && /\s/.test(input.charAt(i))) {
    i++;
  }
  return i;
}

function decodeUnicodeEscape(
  input: string,
  index: number,
): { char: string; nextIndex: number; incomplete: boolean } {
  if (index + 6 > input.length) {
    return { char: "", nextIndex: index, incomplete: true };
  }
  const hex = input.slice(index + 2, index + 6);
  if (!HEX_4_REGEX.test(hex)) {
    return { char: "u", nextIndex: index + 2, incomplete: false };
  }
  const code = Number.parseInt(hex, 16);
  const isHighSurrogate = code >= 0xd800 && code <= 0xdbff;
  if (!isHighSurrogate) {
    return { char: String.fromCharCode(code), nextIndex: index + 6, incomplete: false };
  }
  if (index + 6 === input.length) {
    return { char: "", nextIndex: index, incomplete: true };
  }
  if (input.charAt(index + 6) === "\\") {
    if (index + 12 > input.length) {
      return { char: "", nextIndex: index, incomplete: true };
    }
    const lowHex = input.slice(index + 8, index + 12);
    if (input.charAt(index + 7) === "u" && HEX_4_REGEX.test(lowHex)) {
      const low = Number.parseInt(lowHex, 16);
      if (low >= 0xdc00 && low <= 0xdfff) {
        return { char: String.fromCharCode(code, low), nextIndex: index + 12, incomplete: false };
      }
    }
  }
  return { char: String.fromCharCode(code), nextIndex: index + 6, incomplete: false };
}

function decodePartialJsonString(
  input: string,
  startAfterQuote: number,
): { value: string; nextIndex: number; closed: boolean } {
  let value = "";
  let i = startAfterQuote;

  while (i < input.length) {
    const ch = input.charAt(i);
    if (ch === '"') {
      return { value, nextIndex: i + 1, closed: true };
    }
    if (ch !== "\\") {
      value += ch;
      i++;
      continue;
    }

    if (i + 1 >= input.length) break;
    const esc = input.charAt(i + 1);
    const mapped = SIMPLE_JSON_ESCAPES[esc];
    if (mapped !== undefined) {
      value += mapped;
      i += 2;
      continue;
    }

    if (esc === "u") {
      const unicode = decodeUnicodeEscape(input, i);
      if (unicode.incomplete) break;
      value += unicode.char;
      i = unicode.nextIndex;
      continue;
    }

    value += esc;
    i += 2;
  }

  return { value, nextIndex: i, closed: false };
}

function skipJsonString(input: string, startAfterQuote: number): number {
  let i = startAfterQuote;
  while (i < input.length) {
    const ch = input.charAt(i);
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    i++;
  }
  return -1;
}

function skipJsonComposite(input: string, index: number): number {
  let depth = 0;
  let i = index;

  while (i < input.length) {
    const ch = input.charAt(i);
    if (ch === '"') {
      const next = skipJsonString(input, i + 1);
      if (next === -1) return -1;
      i = next;
      continue;
    }
    if (ch === "{" || ch === "[") {
      depth++;
    } else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return -1;
}

function skipJsonValue(input: string, index: number): number {
  const first = input.charAt(index);
  if (!first) return -1;

  if (first === '"') return skipJsonString(input, index + 1);
  if (first === "{" || first === "[") return skipJsonComposite(input, index);

  let i = index;
  while (i < input.length && !/[\s,}\]]/.test(input.charAt(i))) {
    i++;
  }
  return i < input.length ? i : -1;
}

function findObjectStart(input: string): number {
  let i = skipWhitespace(input, 0);
  if (input.startsWith("```", i)) {
    const newline = input.indexOf("\n", i);
    if (newline === -1) return -1;
    i = skipWhitespace(input, newline + 1);
  }
  return input.charAt(i) === "{" ? i + 1 : -1;
}

function readObjectKeyAndValueStart(
  input: string,
  index: number,
): { key: string; valueIndex: number } | null {
  let i = skipWhitespace(input, index);
  if (input.charAt(i) === ",") {
    i = skipWhitespace(input, i + 1);
  }
  if (input.charAt(i) !== '"') return null;

  const key = decodePartialJsonString(input, i + 1);
  if (!key.closed) return null;

  i = skipWhitespace(input, key.nextIndex);
  if (input.charAt(i) !== ":") return null;

  const valueIndex = skipWhitespace(input, i + 1);
  return valueIndex < input.length ? { key: key.value, valueIndex } : null;
}

function findTopLevelFieldValueIndex(accumulatedJson: string, fieldName: string): number {
  if (!accumulatedJson || !fieldName) return -1;
  let i = findObjectStart(accumulatedJson);
  if (i === -1) return -1;

  while (i < accumulatedJson.length) {
    const member = readObjectKeyAndValueStart(accumulatedJson, i);
    if (!member) return -1;

    if (member.key === fieldName) {
      return member.valueIndex;
    }

    const nextAfterValue = skipJsonValue(accumulatedJson, member.valueIndex);
    if (nextAfterValue === -1) return -1;
    i = nextAfterValue;
  }

  return -1;
}

/**
 * Structurally detects whether a top-level field in a partial JSON object buffer starts a JSON object (`{`).
 * Returns false for `"fieldName": null`, primitives, arrays, or text mentions inside string values.
 */
export function hasTopLevelObjectField(accumulatedJson: string, fieldName: string): boolean {
  const valueIndex = findTopLevelFieldValueIndex(accumulatedJson, fieldName);
  return valueIndex !== -1 && accumulatedJson.charAt(valueIndex) === "{";
}

/**
 * Structurally detects whether a top-level string field in a partial JSON object buffer
 * equals `expectedValue` (closed string token).
 */
export function hasTopLevelStringFieldValue(
  accumulatedJson: string,
  fieldName: string,
  expectedValue: string,
): boolean {
  const valueIndex = findTopLevelFieldValueIndex(accumulatedJson, fieldName);
  if (valueIndex === -1 || accumulatedJson.charAt(valueIndex) !== '"') return false;
  const decoded = decodePartialJsonString(accumulatedJson, valueIndex + 1);
  return decoded.closed && decoded.value === expectedValue;
}

/**
 * Incrementally extracts and unescapes the `coachMessage` string value from a
 * partial JSON object buffer, holding back incomplete trailing escapes.
 */
export function extractCoachMessageSoFar(accumulatedJson: string): string | null {
  const valueIndex = findTopLevelFieldValueIndex(accumulatedJson, "coachMessage");
  if (valueIndex === -1 || accumulatedJson.charAt(valueIndex) !== '"') return null;
  return decodePartialJsonString(accumulatedJson, valueIndex + 1).value;
}

export function createExerciseCleanupJsonSchema(
  muscleGroupsList: string[],
): Record<string, unknown> {
  const muscleProp = createMuscleGroupProperty(muscleGroupsList, "Primary muscle group.");
  const secondaryMuscleProp = createMuscleGroupProperty(
    muscleGroupsList,
    "Secondary muscle group.",
  );

  return {
    type: "object",
    properties: {
      classifications: {
        type: "array",
        description: "Muscle group assignments for unknown exercises.",
        items: {
          type: "object",
          properties: {
            exerciseName: { type: "string" },
            primaryMuscle: muscleProp,
            secondaryMuscles: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  muscleGroup: secondaryMuscleProp,
                  contribution: { type: "number" },
                },
                required: ["muscleGroup"],
              },
            },
            equipmentType: {
              type: "string",
              enum: [...EQUIPMENT_STATIONS],
              description:
                "Primary equipment station: barbell, dumbbell, cable, machine, bodyweight, or other.",
            },
            movementPattern: {
              type: "string",
              enum: [...EXERCISE_MOVEMENT_PATTERNS],
              description:
                "Canonical biomechanical movement pattern: compound_push, compound_pull, compound_squat, compound_hinge, isolation, core, mobility_stretch, or cardio.",
            },
            isPairedDumbbell: {
              type: "boolean",
              description:
                "Set true ONLY when equipmentType is 'dumbbell' and TWO dumbbells are held simultaneously (omit/false for single-dumbbell lifts like Goblet Squat or One-Arm Row, and all non-dumbbell lifts).",
            },
            confidence: {
              type: "number",
              description: "Confidence score 0.0–1.0. Use < 0.8 only when genuinely ambiguous.",
            },
          },
          required: [
            "exerciseName",
            "primaryMuscle",
            "equipmentType",
            "movementPattern",
            "confidence",
          ],
        },
      },
    },
    required: ["classifications"],
  };
}

const roundedInt = z.number().transform((n) => Math.round(n));
const validationIntSchemas = {
  sets: roundedInt.pipe(z.number().min(1).max(20)),
  duration: roundedInt.pipe(z.number().min(1).max(14400)),
  distance: roundedInt.pipe(z.number().min(1).max(100000)),
  rest: roundedInt.pipe(z.number().min(0).max(600)),
  weekNumber: roundedInt.pipe(z.number().min(1).max(4)),
  cycleWeeks: roundedInt.pipe(z.number().min(1).max(4)),
};

function buildExerciseFields() {
  const secondaryMuscleSchema = z.object({
    muscleGroup: z.string(),
    contribution: z.number().optional(),
  });

  return {
    exerciseName: z.string().trim().min(1),
    targetSets: validationIntSchemas.sets,
    targetMetric: z.enum(TARGET_METRICS),
    targetRepsMin: z.number().finite().nullish(),
    targetRepsMax: z.number().finite().nullish(),
    targetDurationSeconds: z.number().finite().nullish(),
    targetDistanceMeters: z.number().finite().nullish(),
    loadType: z.enum(LOAD_TYPES),
    targetWeightKg: z.number().finite().nullish(),
    targetRpe: z.number().min(1).max(10).optional(),
    restSeconds: validationIntSchemas.rest.optional(),
    notes: z.string().optional(),
    supersetId: z.string().optional(),
    isMetabolicProtocol: z.boolean().optional(),
    prescriptionMode: z.enum(["standard", "pain_modified", "user_override"]).optional(),
    primaryMuscle: z.string().optional(),
    secondaryMuscles: z.array(secondaryMuscleSchema).optional(),
    movementPattern: z.enum(EXERCISE_MOVEMENT_PATTERNS).optional(),
    equipmentType: z.enum(EQUIPMENT_STATIONS).optional(),
    isPairedDumbbell: z.boolean().nullish(),
    isUnilateral: z.boolean().optional(),
  };
}

function buildRecommendedExerciseSchema() {
  return z
    .object({
      ...buildExerciseFields(),
      equipmentType: z.enum(EQUIPMENT_STATIONS),
    })
    .transform(normalizeStructuredExerciseFields)
    .refine(hasValidTargetMetricValue, "Missing valid numeric value for declared targetMetric");
}

function buildTrainingPlanSchema() {
  // Missing target metrics pass Zod here so PlanAudit catches them as HardPlanViolation
  // ("missing_target_metric") and triggers the targeted 3.8-flash repair turn instead of burning a fallback model.
  const plannedExerciseSchema = z
    .object({
      ...buildExerciseFields(),
      primaryMuscle: z.string().trim().min(1),
      movementPattern: z.enum(EXERCISE_MOVEMENT_PATTERNS),
      equipmentType: z.enum(EQUIPMENT_STATIONS),
    })
    .transform(normalizeStructuredExerciseFields);

  const plannedSessionSchema = z.object({
    weekNumber: validationIntSchemas.weekNumber,
    sessionLabel: z.string().trim().min(1),
    focusDescription: z.string().trim().min(1),
    sessionFocus: z.enum(SESSION_FOCUS_TYPES),
    exercises: z.array(plannedExerciseSchema).min(1).max(30),
  });

  return z.object({
    cycleWeeks: validationIntSchemas.cycleWeeks,
    sessions: z.array(plannedSessionSchema).min(1).max(28),
  });
}

const coachingAdviceValidationSchema = z.object({
  responseScope: z
    .enum(RESPONSE_SCOPES)
    .nullish()
    .transform((v) => v ?? undefined),
  scratchpad: z
    .string()
    .nullish()
    .transform((v) => v ?? undefined),
  coachMessage: z.string().trim().min(1),
  deloadProposal: z
    .object({ reason: z.string() })
    .nullish()
    .transform((v) => {
      const trimmed = v?.reason?.trim();
      return trimmed ? { reason: trimmed } : undefined;
    }),
  suggestedFollowUps: z.unknown().optional().transform(sanitizeSuggestedFollowUps),
  recommendedWorkout: z
    .array(buildRecommendedExerciseSchema())
    .max(30)
    .nullish()
    .transform((v) => v ?? undefined),
  trainingPlan: buildTrainingPlanSchema()
    .nullish()
    .transform((v) => v ?? undefined),
});

export function parseCoachingAdviceResponse(
  parsedJson: unknown,
  mode: CoachingMode = "execution",
  requireTrainingPlan = false,
): CoachingAdvice {
  const validated = coachingAdviceValidationSchema.parse(parsedJson) as CoachingAdvice;
  if (
    (mode === "planning" || requireTrainingPlan) &&
    (!validated.trainingPlan || validated.trainingPlan.sessions.length === 0)
  ) {
    throw new Error(
      mode === "planning"
        ? "Missing required trainingPlan in planning mode"
        : "Missing required trainingPlan in repair response",
    );
  }
  return validated;
}

const exerciseCleanupValidationSchema = z.object({
  classifications: z.array(
    z
      .object({
        exerciseName: z.string(),
        primaryMuscle: z.string(),
        secondaryMuscles: z
          .array(
            z.object({
              muscleGroup: z.string(),
              contribution: z.number().optional(),
            }),
          )
          .optional(),
        equipmentType: z.enum(EQUIPMENT_STATIONS),
        movementPattern: z.enum(EXERCISE_MOVEMENT_PATTERNS),
        isPairedDumbbell: z.boolean().nullish(),
        confidence: z.number(),
      })
      .transform(({ isPairedDumbbell, ...rest }) => ({
        ...rest,
        ...(rest.equipmentType === "dumbbell" && isPairedDumbbell === true
          ? { isPairedDumbbell: true }
          : {}),
      })),
  ),
});

export function parseClassifyResponse(parsedJson: unknown): ExerciseCleanupResult {
  return exerciseCleanupValidationSchema.parse(parsedJson) as ExerciseCleanupResult;
}
