import assert from "node:assert/strict";
import {
  type BetaEvalSourceDto,
  buildBetaEvalInputSnapshot,
  recordBetaCoachEvalLog,
} from "./betaEvalLog.ts";

function makeSampleDto(): BetaEvalSourceDto & {
  userProfile: BetaEvalSourceDto["userProfile"] & {
    age?: number;
    heightCm?: number;
    weightKg?: number;
    freeUserInput?: string;
  };
} {
  return {
    mode: "execution",
    workoutPhase: "planning",
    workoutStatus: "Not started",
    locale: "de-DE",
    localDate: "2026-12-03",
    userProfile: {
      age: 31,
      heightCm: 180,
      weightKg: 82,
      fitnessGoal: ["build_muscle"],
      fitnessLevel: "intermediate",
      workoutDaysPerWeek: 4,
      workoutDurationMinutes: 60,
      equipmentAccess: ["barbell", "dumbbell"],
      musclePriorities: { Chest: "focus", Quads: "maintain" },
      freeUserInput: "Sensitive personal injury note that must never be logged",
    },
    insights: {
      acwr: 1.15,
      deloadStatus: "none",
      fatigue: {
        shouldDeload: false,
        riskScore: 1,
      },
      muscleGroups: {
        Chest: {
          sets: 12,
          landmark: "at_MAV",
          recoveryReady: true,
          trendStatus: "improving",
        },
      },
      e1rm: {
        "Bench Press": {
          e1rm: 95,
          plateau: false,
          swapRecommended: false,
          progressionIncrementKg: 2.5,
          progression: {
            action: "hold",
            reasonCode: "reps_incomplete",
            lastWeightKg: 78,
            lastReps: [6, 5, 5],
            lastMaxRpe: 9.5,
            targetRepMin: 6,
            targetRepMax: 10,
            targetRpe: 8.5,
            stepKg: 2.5,
            prescribedWeightKg: 78,
            allowWeightIncrease: false,
            isIsolation: false,
            adherence: {
              status: "missed_reps",
              prescribedWeightKg: 78,
              prescribedRepsMin: 6,
              prescribedRepsMax: 10,
            },
          },
        },
      },
    },
    previousMessages: [
      {
        id: "m1",
        timestamp: "2026-12-03T09:55:00.000Z",
        role: "user",
        content: "Hallo",
      },
    ],
  };
}

Deno.test("buildBetaEvalInputSnapshot retains structured telemetry while omitting freeUserInput and biometrics", () => {
  const snapshot = buildBetaEvalInputSnapshot(makeSampleDto());
  const serialized = JSON.stringify(snapshot);

  assert.equal(serialized.includes("Sensitive personal injury note"), false);
  assert.equal("freeUserInput" in snapshot.userProfile, false);
  assert.equal("age" in snapshot.userProfile, false);
  assert.equal("weightKg" in snapshot.userProfile, false);
  assert.deepEqual(snapshot.userProfile, {
    fitnessGoal: ["build_muscle"],
    fitnessLevel: "intermediate",
    workoutDaysPerWeek: 4,
    workoutDurationMinutes: 60,
    equipmentAccess: ["barbell", "dumbbell"],
    musclePriorities: { Chest: "focus", Quads: "maintain" },
  });
  assert.deepEqual(snapshot.workload, {
    acwr: 1.15,
    deloadStatus: "none",
    fatigueRiskScore: 1,
    shouldDeload: false,
  });
  assert.equal(snapshot.exercises["Bench Press"]?.progression?.action, "hold");
  assert.equal(snapshot.muscles.Chest?.landmark, "at_MAV");
  assert.equal(snapshot.meta.previousMessageCount, 1);
});

Deno.test("recordBetaCoachEvalLog inserts expected PostgREST payload with Prefer: return=minimal and fails soft without PII", async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
  const warnings: unknown[][] = [];

  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };

  try {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return new Response(null, { status: 201 });
    }) as typeof fetch;

    const okResult = await recordBetaCoachEvalLog("https://project.supabase.co", "srv-key", {
      subjectDigest: "v1:digest-abc",
      sessionDate: "2026-12-03",
      turnIndex: 1,
      requestKind: "chat",
      coachingMode: "execution",
      workoutPhase: "planning",
      locale: "de-DE",
      model: "gemini-3.8-flash",
      promptVersion: "2026-12-progression-v1",
      question: "Warum 78kg?",
      inputSnapshot: buildBetaEvalInputSnapshot(makeSampleDto()),
      advice: {
        coachMessage: "Wir bleiben bei 78kg.",
        recommendedWorkout: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 6,
            targetRepsMax: 10,
            loadType: "external",
            targetWeightKg: 78,
          },
        ],
      },
      guardrailOverrides: [
        {
          exerciseName: "Bench Press",
          originalWeightKg: 80.5,
          clampedWeightKg: 78,
          action: "hold",
          reasonCode: "reps_incomplete",
        },
      ],
    });

    assert.equal(okResult, true);
    assert.equal(requests[0]?.url, "https://project.supabase.co/rest/v1/beta_coach_eval_logs");
    assert.equal(requests[0]?.headers.get("Prefer"), "return=minimal");
    assert.equal(requests[0]?.body.override_count, 1);
    assert.equal(requests[0]?.body.subject_digest, "v1:digest-abc");

    globalThis.fetch = (async () =>
      new Response('{"error":"bad"}', { status: 500 })) as typeof fetch;
    const httpErrResult = await recordBetaCoachEvalLog("https://project.supabase.co", "srv-key", {
      subjectDigest: "v1:digest-secret",
      sessionDate: "2026-12-03",
      turnIndex: 0,
      requestKind: "session_briefing",
      coachingMode: "execution",
      workoutPhase: "planning",
      locale: "en-US",
      model: "gemini-3.8-flash",
      promptVersion: "2026-12-progression-v1",
      question: "Sensitive question text",
      inputSnapshot: buildBetaEvalInputSnapshot(makeSampleDto()),
      advice: { coachMessage: "Secret response" },
      guardrailOverrides: [],
    });
    assert.equal(httpErrResult, false);

    globalThis.fetch = (async () => {
      throw new TypeError("Network unreachable");
    }) as typeof fetch;
    const throwResult = await recordBetaCoachEvalLog("https://project.supabase.co", "srv-key", {
      subjectDigest: "v1:digest-secret",
      sessionDate: "2026-12-03",
      turnIndex: 0,
      requestKind: "session_briefing",
      coachingMode: "execution",
      workoutPhase: "planning",
      locale: "en-US",
      model: "gemini-3.8-flash",
      promptVersion: "2026-12-progression-v1",
      question: "Sensitive question text",
      inputSnapshot: buildBetaEvalInputSnapshot(makeSampleDto()),
      advice: { coachMessage: "Secret response" },
      guardrailOverrides: [],
    });
    assert.equal(throwResult, false);

    assert.equal(warnings.length, 2);
    const serializedWarnings = JSON.stringify(warnings);
    assert.equal(serializedWarnings.includes("v1:digest-secret"), false);
    assert.equal(serializedWarnings.includes("Sensitive question"), false);
    assert.equal(serializedWarnings.includes("Secret response"), false);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});
