import { fetchWithTimeout } from "./http.ts";
import type { TokenRequestKind } from "./tokenCost.ts";

const BETA_EVAL_INSERT_TIMEOUT_MS = 5_000;

export type BetaCoachRequestKind = Exclude<TokenRequestKind, "classify">;
export type BetaEvalCoachingMode = "planning" | "execution";
export type BetaEvalWorkoutPhase = "planning" | "mid-workout" | "post-workout";
export type BetaEvalMusclePriorities = Partial<Record<string, "focus" | "maintain">>;

export interface WeightClampGuardrailOverride {
  kind?: "weight_clamp";
  exerciseName: string;
  originalWeightKg: number;
  clampedWeightKg: number;
  action: string;
  reasonCode: string;
}

export interface DeloadStripGuardrailOverride {
  kind: "deload_strip";
  reasonCode: "active_deload" | "unsolicited_start_deload" | "negated_or_skeptical_deload";
}

export type BetaEvalGuardrailOverride = WeightClampGuardrailOverride | DeloadStripGuardrailOverride;

export interface BetaEvalSourceDto {
  mode: BetaEvalCoachingMode;
  workoutPhase: BetaEvalWorkoutPhase;
  workoutStatus: string;
  localDate: string;
  locale: string;
  previousMessages: readonly unknown[];
  userProfile: {
    fitnessGoal?: string[];
    fitnessLevel?: string;
    workoutDaysPerWeek?: number;
    workoutDurationMinutes?: number;
    equipmentAccess?: string[];
    musclePriorities?: BetaEvalMusclePriorities;
  };
  insights: {
    acwr: number | null;
    deloadStatus: string;
    fatigue: {
      shouldDeload: boolean;
      riskScore: number;
    };
    muscleGroups: Record<
      string,
      {
        sets: number;
        landmark: string;
        recoveryReady: boolean;
        trendStatus?: string;
      }
    >;
    e1rm: Record<
      string,
      {
        e1rm: number;
        plateau: boolean;
        swapRecommended: boolean;
        progressionIncrementKg: number;
        progression?: Record<string, unknown>;
      }
    >;
  };
}

export interface BetaCoachEvalInputSnapshot {
  userProfile: {
    fitnessGoal?: string[];
    fitnessLevel?: string;
    workoutDaysPerWeek?: number;
    workoutDurationMinutes?: number;
    equipmentAccess?: string[];
    musclePriorities?: BetaEvalMusclePriorities;
  };
  workload: {
    acwr: number | null;
    deloadStatus: string;
    fatigueRiskScore: number;
    shouldDeload: boolean;
  };
  exercises: Record<
    string,
    {
      e1rm: number;
      plateau: boolean;
      swapRecommended: boolean;
      progressionIncrementKg: number;
      progression?: Record<string, unknown>;
    }
  >;
  muscles: Record<
    string,
    {
      sets: number;
      landmark: string;
      recoveryReady: boolean;
      trendStatus?: string;
    }
  >;
  meta: {
    mode: BetaEvalCoachingMode;
    workoutPhase: BetaEvalWorkoutPhase;
    workoutStatus: string;
    localDate: string;
    locale: string;
    previousMessageCount: number;
  };
}

export interface RecordBetaCoachEvalLogParams {
  subjectDigest: string;
  sessionDate: string;
  turnIndex: number;
  requestKind: BetaCoachRequestKind;
  coachingMode: BetaEvalCoachingMode;
  workoutPhase: BetaEvalWorkoutPhase;
  locale: string;
  model: string;
  promptVersion: string;
  question: string | null;
  inputSnapshot: BetaCoachEvalInputSnapshot;
  advice: object;
  guardrailOverrides: readonly BetaEvalGuardrailOverride[];
}

/**
 * Extracts a strict allowlisted telemetry snapshot from the request DTO.
 * Explicitly omits freeUserInput, biometrics, and raw user identifiers (ADR-0003).
 */
export function buildBetaEvalInputSnapshot(dto: BetaEvalSourceDto): BetaCoachEvalInputSnapshot {
  const exercises: BetaCoachEvalInputSnapshot["exercises"] = {};
  for (const [name, item] of Object.entries(dto.insights.e1rm)) {
    exercises[name] = {
      e1rm: item.e1rm,
      plateau: item.plateau,
      swapRecommended: item.swapRecommended,
      progressionIncrementKg: item.progressionIncrementKg,
      ...(item.progression ? { progression: item.progression } : {}),
    };
  }

  const muscles: BetaCoachEvalInputSnapshot["muscles"] = {};
  for (const [name, item] of Object.entries(dto.insights.muscleGroups)) {
    muscles[name] = {
      sets: item.sets,
      landmark: item.landmark,
      recoveryReady: item.recoveryReady,
      ...(item.trendStatus ? { trendStatus: item.trendStatus } : {}),
    };
  }

  const sanitizedPriorities: Record<string, "focus" | "maintain"> = {};
  if (dto.userProfile.musclePriorities) {
    for (const [muscle, priority] of Object.entries(dto.userProfile.musclePriorities)) {
      if (priority === "focus" || priority === "maintain") {
        sanitizedPriorities[muscle] = priority;
      }
    }
  }

  return {
    userProfile: {
      ...(dto.userProfile.fitnessGoal ? { fitnessGoal: dto.userProfile.fitnessGoal } : {}),
      ...(dto.userProfile.fitnessLevel ? { fitnessLevel: dto.userProfile.fitnessLevel } : {}),
      ...(dto.userProfile.workoutDaysPerWeek !== undefined
        ? { workoutDaysPerWeek: dto.userProfile.workoutDaysPerWeek }
        : {}),
      ...(dto.userProfile.workoutDurationMinutes !== undefined
        ? { workoutDurationMinutes: dto.userProfile.workoutDurationMinutes }
        : {}),
      ...(dto.userProfile.equipmentAccess
        ? { equipmentAccess: dto.userProfile.equipmentAccess }
        : {}),
      ...(Object.keys(sanitizedPriorities).length > 0
        ? { musclePriorities: sanitizedPriorities }
        : {}),
    },
    workload: {
      acwr: dto.insights.acwr,
      deloadStatus: dto.insights.deloadStatus,
      fatigueRiskScore: dto.insights.fatigue.riskScore,
      shouldDeload: dto.insights.fatigue.shouldDeload,
    },
    exercises,
    muscles,
    meta: {
      mode: dto.mode,
      workoutPhase: dto.workoutPhase,
      workoutStatus: dto.workoutStatus,
      localDate: dto.localDate,
      locale: dto.locale,
      previousMessageCount: dto.previousMessages.length,
    },
  };
}

/**
 * Persists a pseudonymized beta coaching evaluation turn to Supabase (fail-soft, zero PII logs).
 */
export async function recordBetaCoachEvalLog(
  supabaseUrl: string,
  serviceRoleKey: string,
  params: RecordBetaCoachEvalLogParams,
): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/beta_coach_eval_logs`,
      {
        method: "POST",
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          subject_digest: params.subjectDigest,
          session_date: params.sessionDate,
          turn_index: Math.max(0, Math.floor(params.turnIndex)),
          request_kind: params.requestKind,
          coaching_mode: params.coachingMode,
          workout_phase: params.workoutPhase,
          locale: params.locale,
          model: params.model,
          prompt_version: params.promptVersion,
          question: params.question,
          input_snapshot: params.inputSnapshot,
          advice: params.advice,
          guardrail_overrides: params.guardrailOverrides,
          override_count: params.guardrailOverrides.length,
        }),
      },
      BETA_EVAL_INSERT_TIMEOUT_MS,
    );

    void res.body?.cancel().catch(() => {});

    if (!res.ok) {
      console.warn(`[betaEvalLog] insert failed HTTP ${res.status}`);
      return false;
    }

    return true;
  } catch (err) {
    console.warn(`[betaEvalLog] insert error: ${err instanceof Error ? err.name : "unknown"}`);
    return false;
  }
}
