import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDeloadPhaseContext } from "@/modules/deload/domain";
import { trainingDayIso, trainingDayStartMs } from "@/modules/sharedKernel/domain";
import { calculateTrainingInsights } from "@/modules/trainingInsights/domain";
import { assembleCoachingPrompt } from "../../../../supabase/functions/ai-coach/prompt";
import { coachActionRequestDtoSchema } from "../../../../supabase/functions/ai-coach/schemas";
import { type CoachingAdviceRequest, resolveTrainingPhaseSnapshot, TrainingPlan } from "../domain";

const { captureMessageMock, captureExceptionMock } = vi.hoisted(() => ({
  captureMessageMock: vi.fn(),
  captureExceptionMock: vi.fn(),
}));

vi.mock("@sentry/vue", () => ({
  addBreadcrumb: vi.fn(),
  captureMessage: captureMessageMock,
  captureException: captureExceptionMock,
}));

import {
  buildCoachActionRequestDto,
  recoverCoachingAdvice,
  requestCoachingAdvice,
} from "./requestCoachingAdvice";

function createBaseRequest(
  overrides: Partial<CoachingAdviceRequest> = {},
  now: Date = new Date(),
): CoachingAdviceRequest {
  const insights =
    overrides.insights ?? calculateTrainingInsights(overrides.exerciseLogs ?? [], now);
  const activePlan = overrides.activePlan instanceof TrainingPlan ? overrides.activePlan : null;
  const phaseSnapshot =
    overrides.phaseSnapshot ??
    resolveTrainingPhaseSnapshot({
      plan: activePlan,
      baseCompletions: [],
      deloadContext: resolveDeloadPhaseContext([], now),
      logs: overrides.exerciseLogs ?? [],
    });

  return {
    accessToken: "test-access-token",
    userProfile: {
      workoutDaysPerWeek: 3,
      fitnessGoal: ["build_muscle"],
    },
    insights,
    exerciseLogs: [],
    trainingSummaries: [],
    previousMessages: [],
    events: [],
    ...overrides,
    phaseSnapshot,
  };
}

describe("requestCoachingAdvice", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("returns unauthorized without calling the backend when accessToken is empty", async () => {
    const result = await requestCoachingAdvice(createBaseRequest({ accessToken: "" }));
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe("unauthorized");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends structured CoachActionRequestDto without contents and parses { advice } response", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        advice: {
          coachMessage: "Your new plan is ready!",
          scratchpad: "Balanced Chest and Quad volume.",
          recommendedWorkout: [
            {
              exerciseName: "Bench Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              restSeconds: 120,
              primaryMuscle: "Chest",
              equipmentType: "barbell",
              loadType: "external",
              targetWeightKg: 80,
            },
          ],
          suggestedFollowUps: [{ label: "Swap Bench?", prompt: "Can we swap Bench Press?" }],
        },
        quota: { currentCount: 1, dailyLimit: 15, resetAt: "2026-11-16T00:00:00.000Z" },
      }),
    });

    const result = await requestCoachingAdvice(
      createBaseRequest({
        question: "What should I train today?",
      }),
    );

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.advice.coachMessage).toBe("Your new plan is ready!");
      expect(result.value.advice.scratchpad).toBe("Balanced Chest and Quad volume.");
      expect(result.value.requestPayload).toBeUndefined();
    }

    const requestBody = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as Record<
      string,
      unknown
    >;
    expect(requestBody.action).toBe("coach");
    expect(requestBody.clientRequestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(requestBody.question).toBe("What should I train today?");
    expect(requestBody.contents).toBeUndefined();
    expect(() => coachActionRequestDtoSchema.parse(requestBody)).not.toThrow();
  });

  it("maps 401 and 429 HTTP responses to domain errors", async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ error: "unauthorized" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: "rate-limit-exceeded" }),
      });

    const unauthorizedResult = await requestCoachingAdvice(createBaseRequest());
    expect(unauthorizedResult.isErr() && unauthorizedResult.error).toBe("unauthorized");

    const rateLimitResult = await requestCoachingAdvice(createBaseRequest());
    expect(rateLimitResult.isErr() && rateLimitResult.error).toBe("rate-limit-exceeded");
  });

  it("returns generate-content-stream-failed when backend response breaks coach payload schema", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        advice: { coachMessage: "" },
      }),
    });

    const result = await requestCoachingAdvice(createBaseRequest());
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe("generate-content-stream-failed");
    }
  });

  it("strips activePlan on planning mode, preserves pre-computed activePlan in execution mode", () => {
    const existingPlan = TrainingPlan.create("2026-11-01T08:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Day 1",
        focusDescription: "Squat",
        exercises: [
          {
            exerciseName: "Squat",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 5,
            targetRepsMax: 5,
          },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Day 2",
        focusDescription: "Bench",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
    ]);

    const planningNow = new Date("2026-11-10T10:00:00.000Z");
    const completedW1S1 = [
      {
        sessionId: "W1-S1",
        completedTrainingDay: "2026-11-08",
        completedAt: "2026-11-08T10:00:00.000Z",
        source: "auto" as const,
      },
    ];
    const snapshotWithW1S1 = resolveTrainingPhaseSnapshot({
      plan: existingPlan,
      baseCompletions: completedW1S1,
      deloadContext: resolveDeloadPhaseContext([], planningNow),
      logs: [],
    });

    const planningDto = buildCoachActionRequestDto(
      createBaseRequest({
        mode: "planning",
        activePlan: existingPlan,
        phaseSnapshot: snapshotWithW1S1,
      }),
    );
    expect(planningDto.activePlan).toBeNull();
    expect(planningDto.completedSessionKeys).toEqual([]);
    expect(planningDto.previousCycle).toMatchObject({
      createdAt: existingPlan.createdAt,
      cycleWeeks: 2,
      completedCount: 1,
    });
    expect(planningDto.previousCycle?.sessions).toHaveLength(2);
    expect(coachActionRequestDtoSchema.safeParse(planningDto).success).toBe(true);

    const executionDto = buildCoachActionRequestDto(
      createBaseRequest({
        mode: "execution",
        activePlan: existingPlan,
        phaseSnapshot: snapshotWithW1S1,
      }),
      {},
      planningNow,
    );
    expect(executionDto.activePlan).not.toBeNull();
    expect(executionDto.previousCycle).toBeUndefined();
    // Progress-derived week number: W1-S2 is still in Week 1
    expect(executionDto.activePlan?.currentWeekNumber).toBe(1);
    expect(executionDto.activePlan?.nextUncompletedSessionKey).toBe("W1-S2");
    expect(executionDto.completedSessionKeys).toEqual(["W1-S1"]);
  });

  it("passes strict frontend DTO contract parity with backend coachActionRequestDtoSchema", () => {
    const now = new Date("2026-11-15T10:30:00.000Z");
    const logs = [
      {
        id: "log-1",
        exerciseName: "Bench Press",
        reps: 8,
        weight: 80,
        rpe: 8,
        loggedAt: new Date("2026-11-14T10:00:00.000Z"),
      },
    ];
    const insights = calculateTrainingInsights(logs);
    const plan = TrainingPlan.create("2026-11-08T08:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Push A",
        focusDescription: "Chest",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 10,
          },
        ],
      },
    ]);

    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        mode: "execution",
        userProfile: {
          workoutDaysPerWeek: 3,
          workoutDurationMinutes: 45,
          fitnessGoal: ["build_muscle"],
        },
        insights,
        exerciseLogs: logs,
        activePlan: plan,
        events: [{ id: "e1", type: "travel", dates: ["2026-11-16"] }],
        previousMessages: [
          {
            id: "u1",
            role: "user",
            content: "# session\ndate: 2026-11-15\n# question\nCan I press heavier today?",
            sessionId: "s1",
            timestamp: "2026-11-15T09:00:00.000Z",
            logsCount: 0,
          },
          {
            id: "c1",
            role: "coach",
            content: JSON.stringify({
              coachMessage: "Yes, aim for 82.5kg.",
              scratchpad: "Secret model rationale",
              trainingPlan: { cycleWeeks: 2, sessions: [] },
              suggestedFollowUps: [{ label: "More", prompt: "Tell me more" }],
            }),
            sessionId: "s1",
            timestamp: "2026-11-15T09:01:00.000Z",
            logsCount: 0,
          },
        ],
        question: "Should I add incline dumbbell press?",
      }),
      {},
      now,
    );

    const parsed = coachActionRequestDtoSchema.parse(dto);
    expect(parsed.userProfile.workoutDurationMinutes).toBe(45);
    expect(parsed.insights.e1rm["Bench Press"]?.primaryMuscle).toBe("Chest");
    expect(parsed.insights.e1rm["Bench Press"]?.progressionIncrementKg).toBe(2.5);
    expect(parsed.previousMessages[0]?.content).toBe("Can I press heavier today?");
    expect(parsed.previousMessages[1]?.content).not.toContain("Secret model rationale");
    expect(parsed.previousMessages[1]?.content).not.toContain("trainingPlan");
  });

  it("groups multi-year trainingSummaries into at most 12 chronological months instead of slicing last 12 rows", () => {
    const now = new Date("2026-11-15T10:30:00.000Z");
    const summaries = [];

    // 14 distinct months spanning 2025-09 through 2026-10, 3 exercises each (42 rows > 12),
    // provided out of chronological order (2026 rows before 2025 rows).
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.UTC(2025, 8 + i, 1));
      const year = d.getUTCFullYear();
      const month = d.getUTCMonth() + 1;
      for (const [exerciseName, sets] of [
        ["Bench Press", 18],
        ["Squat", 15],
        ["Deadlift", 9],
      ] as const) {
        summaries.push({
          year,
          month,
          workoutDays: 12,
          exerciseName,
          sets,
          totalReps: sets * 8,
          maxWeight: 100 + i,
          totalVolume: sets * 8 * (80 + i),
        });
      }
    }

    // Add >20 exercises in 2026-10 plus dirty rows to verify per-month cap and sanitization
    for (let j = 1; j <= 20; j++) {
      summaries.push({
        year: 2026,
        month: 10,
        workoutDays: 12,
        exerciseName: `Accessory ${j}`,
        sets: 1,
      });
    }
    summaries.push({
      year: 2026,
      month: 10,
      workoutDays: 99,
      exerciseName: "   ",
      sets: 5,
    });

    const dto = buildCoachActionRequestDto(
      createBaseRequest({ trainingSummaries: summaries }),
      {},
      now,
    );

    const parsed = coachActionRequestDtoSchema.parse(dto);
    expect(parsed.trainingSummaries).toHaveLength(12);
    expect(parsed.trainingSummaries.map((m) => `${m.year}-${m.month}`)).toEqual([
      "2025-11",
      "2025-12",
      "2026-1",
      "2026-2",
      "2026-3",
      "2026-4",
      "2026-5",
      "2026-6",
      "2026-7",
      "2026-8",
      "2026-9",
      "2026-10",
    ]);
    const latestMonth = parsed.trainingSummaries.at(-1);
    expect(latestMonth?.exercises).toHaveLength(20);
    expect(latestMonth?.exercises.slice(0, 3).map((e) => e.exerciseName)).toEqual([
      "Bench Press",
      "Squat",
      "Deadlift",
    ]);

    const prompt = assembleCoachingPrompt(parsed);
    expect(prompt).toContain("2025-11 (12d):");
    expect(prompt).toContain("2026-10 (12d):");
    expect(prompt).not.toContain("2025-09 (12d):");
    expect(prompt.indexOf("2025-11")).toBeLessThan(prompt.indexOf("2026-10"));
    expect(new TextEncoder().encode(JSON.stringify(parsed)).byteLength).toBeLessThan(100 * 1024);
  });

  it("omits previousMessages in planning mode and strips recommendedWorkout from older coach messages in execution mode", () => {
    const now = new Date("2026-11-15T10:30:00.000Z");
    const makeCoachMsg = (id: string, label: string) => ({
      id,
      role: "coach" as const,
      sessionId: "2026-11-15",
      timestamp: `2026-11-15T10:0${id}:00.000Z`,
      logsCount: 0,
      content: JSON.stringify({
        coachMessage: `Reply ${label}`,
        recommendedWorkout: [{ exerciseName: `Exercise ${label}`, targetSets: 3 }],
      }),
    });
    const history = [
      makeCoachMsg("1", "oldest"),
      makeCoachMsg("2", "second-latest"),
      makeCoachMsg("3", "latest"),
    ];

    const activePlan = TrainingPlan.create("2026-11-01T10:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Upper A",
        focusDescription: "Chest",
        exercises: [{ exerciseName: "Bench Press", targetSets: 3 }],
      },
    ]);
    const execDto = buildCoachActionRequestDto(
      createBaseRequest({
        mode: "execution",
        activePlan,
        previousMessages: history,
        question: "Swap calves?",
      }),
      {},
      now,
    );
    expect(execDto.previousMessages).toHaveLength(3);
    expect(execDto.previousMessages[0]?.content).not.toContain("recommendedWorkout");
    expect(execDto.previousMessages[0]?.content).toContain("Reply oldest");
    expect(execDto.previousMessages[1]?.content).toContain("Exercise second-latest");
    expect(execDto.previousMessages[2]?.content).toContain("Exercise latest");

    const planningDto = buildCoachActionRequestDto(
      createBaseRequest({
        mode: "planning",
        previousMessages: history,
        question: "New plan",
      }),
      {},
      now,
    );
    expect(planningDto.previousMessages).toEqual([]);
  });

  it("sanitizes out-of-range profile numbers, truncates long e1rm keys, and passes now into session resolution", () => {
    const now = new Date("2026-11-15T10:30:00.000Z");
    const longExerciseName = `Extremely Long Exercise Name ${"x".repeat(130)}`;
    const logs = [
      {
        id: "log-1",
        exerciseName: longExerciseName,
        reps: 10,
        weight: 50,
        rpe: 8,
        loggedAt: new Date("2026-11-15T10:15:00.000Z"),
      },
    ];
    const insights = calculateTrainingInsights(logs);

    const dto = buildCoachActionRequestDto(
      createBaseRequest(
        {
          userProfile: {
            age: 250,
            heightCm: 20,
            weightKg: 999,
            workoutDaysPerWeek: 12,
            workoutDurationMinutes: 2,
          },
          insights,
          exerciseLogs: logs,
        },
        now,
      ),
      {},
      now,
    );

    const parsed = coachActionRequestDtoSchema.parse(dto);
    expect(parsed.workoutPhase).toBe("mid-workout");
    expect(parsed.sessionStartBoundaryMs).toBe(trainingDayStartMs(trainingDayIso(now)));
    expect(parsed.userProfile.age).toBeUndefined();
    expect(parsed.userProfile.heightCm).toBeUndefined();
    expect(parsed.userProfile.weightKg).toBeUndefined();
    expect(parsed.userProfile.workoutDaysPerWeek).toBeUndefined();
    expect(parsed.userProfile.workoutDurationMinutes).toBeUndefined();
    expect(Object.keys(parsed.insights.e1rm)[0]?.length).toBeLessThanOrEqual(120);
  });

  it("clamps and sanitizes out-of-range activePlan values so DTO validation never fails", () => {
    const now = new Date("2026-11-15T10:30:00.000Z");
    const dirtyPlan = {
      id: "plan-dirty",
      createdAt: "2026-11-01T00:00:00.000Z",
      cycleWeeks: 8,
      sessions: [
        {
          id: "W1-S1",
          weekNumber: 9,
          sessionLabel: "Upper A",
          focusDescription: "Strength",
          exercises: [
            { exerciseName: "   ", targetSets: 3 },
            {
              exerciseName: "Bench Press",
              targetSets: 40,
              targetDurationSeconds: 99999,
              targetDistanceMeters: 500000,
              targetRpe: 15,
              restSeconds: 999,
            },
          ],
        },
      ],
      getCurrentWeekNumber: () => 9,
      getNextSession: () => undefined,
      getNextUncompletedSession: () => undefined,
    } as unknown as CoachingAdviceRequest["activePlan"];

    const dto = buildCoachActionRequestDto(createBaseRequest({ activePlan: dirtyPlan }), {}, now);

    const parsed = coachActionRequestDtoSchema.parse(dto);
    expect(parsed.activePlan?.cycleWeeks).toBe(4);
    expect(parsed.activePlan?.currentWeekNumber).toBe(4);
    expect(parsed.activePlan?.sessions[0]?.weekNumber).toBe(4);
    expect(parsed.activePlan?.sessions[0]?.exercises).toHaveLength(1);
    expect(parsed.activePlan?.sessions[0]?.exercises[0]?.targetSets).toBe(20);
    expect(parsed.activePlan?.sessions[0]?.exercises[0]?.restSeconds).toBe(600);
    expect(parsed.activePlan?.sessions[0]?.exercises[0]?.targetRpe).toBe(10);
  });

  it("recovers completed advice, persists learned muscle groups, and maps 202/404/502 responses", async () => {
    const clientRequestId = "11111111-1111-4111-8111-111111111111";

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: async () => ({ status: "processing" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: "completed",
          advice: {
            coachMessage: "Recovered plan!",
            recommendedWorkout: [
              {
                exerciseName: "Cable Lateral Raise XYZ",
                targetSets: 3,
                targetMetric: "reps",
                targetRepsMin: 12,
                targetRepsMax: 15,
                primaryMuscle: "Side Delts",
                equipmentType: "cable",
                movementPattern: "isolation",
                loadType: "external",
                targetWeightKg: 10,
              },
            ],
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: "not-found" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: async () => ({ status: "failed", error: "coaching-request-failed" }),
      });

    const processingRes = await recoverCoachingAdvice(clientRequestId, "token");
    expect(processingRes.isOk() && processingRes.value).toEqual({ status: "processing" });

    const completedRes = await recoverCoachingAdvice(clientRequestId, "token");
    expect(completedRes.isOk()).toBe(true);
    if (completedRes.isOk() && completedRes.value.status === "completed") {
      expect(completedRes.value.advice.coachMessage).toBe("Recovered plan!");
    }
    // Verify persistLearnedMuscleGroups persisted full ExerciseMetadata into exerciseMetadata-v2
    const storedMuscles = localStorage.getItem("exerciseMetadata-v2");
    expect(storedMuscles).toContain("Side Delts");
    expect(storedMuscles).toContain("cable");

    const notFoundRes = await recoverCoachingAdvice(clientRequestId, "token");
    expect(notFoundRes.isErr() && notFoundRes.error).toBe("not-found");

    const serverFailedRes = await recoverCoachingAdvice(clientRequestId, "token");
    expect(serverFailedRes.isErr() && serverFailedRes.error).toBe("server-failed");
  });

  it("streams live SSE preview chunks across UTF-8/CRLF splits, completes advice, and learns muscle groups", async () => {
    const encoder = new TextEncoder();
    const rawSse =
      'event: preview\r\ndata: {"text":"Focus on "}\r\n\r\n' +
      'event: preview\ndata: {"text":"Focus on Progressive Overload 💪"}\n\n' +
      `event: complete\ndata: ${JSON.stringify({
        advice: {
          coachMessage: "Focus on Progressive Overload 💪",
          recommendedWorkout: [
            {
              exerciseName: "Incline DB Press",
              targetSets: 3,
              targetMetric: "reps",
              targetRepsMin: 8,
              targetRepsMax: 10,
              primaryMuscle: "Chest",
              equipmentType: "dumbbell",
              movementPattern: "compound_push",
              loadType: "external",
              targetWeightKg: 50,
              isPairedDumbbell: true,
            },
          ],
        },
        quota: { currentCount: 2, dailyLimit: 15, resetAt: "2026-11-16T00:00:00.000Z" },
      })}\n\n`;

    const bytes = encoder.encode(rawSse);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // Split across multi-byte UTF-8 emoji and SSE frame boundaries
        controller.enqueue(bytes.slice(0, 22));
        controller.enqueue(bytes.slice(22, 68));
        controller.enqueue(bytes.slice(68, 120));
        controller.enqueue(bytes.slice(120));
        controller.close();
      },
    });

    fetchMock.mockResolvedValueOnce(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      }),
    );

    const previews: string[] = [];
    const result = await requestCoachingAdvice(
      createBaseRequest({
        onStreamPreview: (text) => previews.push(text),
      }),
    );

    expect(previews).toEqual(["Focus on ", "Focus on Progressive Overload 💪"]);
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.advice.coachMessage).toBe("Focus on Progressive Overload 💪");
    }
    expect(localStorage.getItem("exerciseMetadata-v2")).toContain("Chest");
    expect(body.locked).toBe(false);
  });

  it("maps SSE event: error to coaching-request-server-error", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: preview\ndata: {"text":"Start"}\n\n'));
        controller.enqueue(
          encoder.encode('event: error\ndata: {"error":"coaching-request-failed"}\n\n'),
        );
        controller.close();
      },
    });
    fetchMock.mockResolvedValueOnce(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const previews: string[] = [];
    const result = await requestCoachingAdvice(
      createBaseRequest({
        onStreamPreview: (text) => previews.push(text),
      }),
    );

    expect(previews).toEqual(["Start"]);
    expect(result.isErr() && result.error).toBe("coaching-request-server-error");
    expect(body.locked).toBe(false);
  });

  it("maps unexpected SSE stream termination before complete to coaching-request-failed and releases lock", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: preview\ndata: {"text":"Halfway..."}\n\n'));
        controller.close();
      },
    });
    fetchMock.mockResolvedValueOnce(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const result = await requestCoachingAdvice(createBaseRequest());

    expect(result.isErr() && result.error).toBe("coaching-request-failed");
    expect(body.locked).toBe(false);
  });

  it("aborts stalled SSE stream on client timeout and releases reader lock", async () => {
    vi.useFakeTimers();
    let capturedBody: ReadableStream<Uint8Array> | null = null;
    fetchMock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      capturedBody = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("Aborted", "AbortError"));
          });
        },
      });
      return new Response(capturedBody, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    });

    const pending = requestCoachingAdvice(
      createBaseRequest({
        previousMessages: [
          {
            id: "m1",
            role: "user",
            content: "Warmup?",
            timestamp: "2026-11-15T10:00:00.000Z",
            sessionId: "2026-11-15",
            logsCount: 0,
          },
        ],
        mode: "execution",
      }),
    );

    await vi.advanceTimersByTimeAsync(85_100);
    const result = await pending;

    expect(result.isErr() && result.error).toBe("coaching-request-failed");
    expect(capturedBody).not.toBeNull();
    expect((capturedBody as ReadableStream<Uint8Array> | null)?.locked).toBe(false);
  });

  it("preserves isMetabolicProtocol on planned trainingPlan exercises through response parsing and DTO mapping", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        advice: {
          coachMessage: "Circuit week ready!",
          trainingPlan: {
            cycleWeeks: 1,
            sessions: [
              {
                weekNumber: 1,
                sessionLabel: "Metabolic",
                focusDescription: "Conditioning",
                sessionFocus: "cardio_mobility",
                exercises: [
                  {
                    exerciseName: "Battle Ropes",
                    targetSets: 4,
                    targetMetric: "duration",
                    targetDurationSeconds: 30,
                    isMetabolicProtocol: true,
                    primaryMuscle: "Upper Back",
                    movementPattern: "cardio",
                    equipmentType: "other",
                    loadType: "none",
                  },
                ],
              },
            ],
          },
        },
      }),
    });

    const result = await requestCoachingAdvice(createBaseRequest({ mode: "planning" }));
    expect(result.isOk()).toBe(true);
    if (result.isOk() && result.value.advice.trainingPlan) {
      expect(result.value.advice.trainingPlan.sessions[0]?.exercises[0]?.isMetabolicProtocol).toBe(
        true,
      );
      const savedPlan = TrainingPlan.create(
        "2026-11-15T10:00:00.000Z",
        result.value.advice.trainingPlan.cycleWeeks,
        result.value.advice.trainingPlan.sessions,
      );
      const roundTrippedDto = buildCoachActionRequestDto(
        createBaseRequest({
          mode: "execution",
          activePlan: savedPlan,
        }),
      );
      expect(roundTrippedDto.activePlan?.sessions[0]?.exercises[0]?.isMetabolicProtocol).toBe(true);
    }
  });

  it("maps malformed or truncated JSON inside an SSE frame cleanly to coaching-request-failed instead of throwing SyntaxError", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('event: preview\ndata: {"text":"Valid"}\n\n'));
          controller.enqueue(
            encoder.encode('event: complete\ndata: {"advice":{"coachMessage":"Cut\n\n'),
          );
          controller.close();
        },
      });
      fetchMock.mockResolvedValueOnce(
        new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      );

      const result = await requestCoachingAdvice(createBaseRequest());
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error).toBe("coaching-request-failed");
      }
      expect(consoleErrorSpy).toHaveBeenCalled();
      const loggedErr = consoleErrorSpy.mock.calls[0]?.[1];
      expect(loggedErr).toBeInstanceOf(Error);
      expect(loggedErr).not.toBeInstanceOf(SyntaxError);
      expect((loggedErr as Error).message).toBe("coaching-stream-incomplete");
      expect(body.locked).toBe(false);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it("maps primitive or null JSON SSE payloads cleanly to coaching-request-failed instead of TypeError", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("event: preview\ndata: null\n\n"));
          controller.close();
        },
      });
      fetchMock.mockResolvedValueOnce(
        new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      );

      const result = await requestCoachingAdvice(createBaseRequest());
      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error).toBe("coaching-request-failed");
      }
      const loggedErr = consoleErrorSpy.mock.calls[0]?.[1];
      expect(loggedErr).toBeInstanceOf(Error);
      expect(loggedErr).not.toBeInstanceOf(TypeError);
      expect((loggedErr as Error).message).toBe("coaching-stream-incomplete");
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it("normalizes and caps userProfile.equipmentAccess in buildCoachActionRequestDto so custom equipment satisfies coachActionRequestDtoSchema", () => {
    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        userProfile: {
          workoutDaysPerWeek: 4,
          fitnessGoal: ["build_muscle"],
          equipmentAccess: [
            "  Dumbbells  ",
            "  Smith   Machine ",
            "a",
            "smith machine",
            "Hack\nSquat",
            ...Array.from({ length: 35 }, (_, i) => `Custom ${i + 1}`),
          ],
        },
      }),
    );

    expect(dto.userProfile.equipmentAccess).toHaveLength(30);
    expect(dto.userProfile.equipmentAccess?.slice(0, 3)).toEqual([
      "dumbbells",
      "Smith Machine",
      "HackSquat",
    ]);
    expect(() => coachActionRequestDtoSchema.parse(dto)).not.toThrow();
  });

  it("maps HTTP 402 to payment-required without Sentry capture and emits updated entitlement", async () => {
    const entitlement = {
      source: "free_allowance" as const,
      canUseCoach: false,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:00:00.000Z",
      freeAllowance: { coachUsed: 30, coachLimit: 30, classifyUsed: 10, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "payment-required", entitlement }), {
        status: 402,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const onEntitlementUpdate = vi.fn();

    const result = await requestCoachingAdvice(
      createBaseRequest({ question: "One more tip?", onEntitlementUpdate }),
    );

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe("payment-required");
    }
    expect(onEntitlementUpdate).toHaveBeenCalledWith(entitlement);
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("hydrates onEntitlementUpdate from HTTP 429 rate-limit-exceeded responses", async () => {
    const entitlement = {
      source: "free_allowance" as const,
      canUseCoach: true,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:00:00.000Z",
      freeAllowance: { coachUsed: 5, coachLimit: 30, classifyUsed: 0, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "rate-limit-exceeded", entitlement }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const onEntitlementUpdate = vi.fn();

    const result = await requestCoachingAdvice(
      createBaseRequest({ question: "Daily limit check?", onEntitlementUpdate }),
    );

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toBe("rate-limit-exceeded");
    }
    expect(onEntitlementUpdate).toHaveBeenCalledWith(entitlement);
  });

  it("hydrates piggybacked entitlement from completed SSE and recover responses", async () => {
    const entitlement = {
      source: "free_allowance" as const,
      canUseCoach: true,
      canUseClassify: true,
      evaluatedAt: "2026-11-26T12:01:00.000Z",
      freeAllowance: { coachUsed: 2, coachLimit: 30, classifyUsed: 0, classifyLimit: 40 },
      subscription: null,
      inviteGrant: null,
      hasCustomerPortal: false,
    };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        advice: { coachMessage: "Keep pushing!" },
        entitlement,
      }),
    });
    const onEntitlementUpdate = vi.fn();

    const coachRes = await requestCoachingAdvice(createBaseRequest({ onEntitlementUpdate }));
    expect(coachRes.isOk()).toBe(true);
    if (coachRes.isOk()) {
      expect(coachRes.value.entitlement).toEqual(entitlement);
    }
    expect(onEntitlementUpdate).toHaveBeenCalledWith(entitlement);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        status: "completed",
        advice: { coachMessage: "Recovered!" },
        entitlement,
      }),
    });
    const recoverRes = await recoverCoachingAdvice("req-1", "test-access-token");
    expect(recoverRes.isOk()).toBe(true);
    if (recoverRes.isOk() && recoverRes.value.status === "completed") {
      expect(recoverRes.value.entitlement).toEqual(entitlement);
    }
  });

  it("forwards trimmed locale in buildCoachActionRequestDto and defaults empty or missing to en-US", () => {
    const withLocale = buildCoachActionRequestDto(createBaseRequest({ locale: " de-DE " }));
    expect(withLocale.locale).toBe("de-DE");

    const withoutLocale = buildCoachActionRequestDto(createBaseRequest());
    expect(withoutLocale.locale).toBe("en-US");

    const emptyLocale = buildCoachActionRequestDto(createBaseRequest({ locale: "   " }));
    expect(emptyLocale.locale).toBe("en-US");
  });

  it("computes ProgressionPrescription and ExerciseAdherence per exercise and prevents 1.25kg dumbbell increments", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    const logs = [
      {
        id: "1",
        exerciseName: "Bankdrücken",
        loggedAt: new Date("2026-11-28T10:00:00.000Z"),
        weight: 78,
        reps: 6,
        rpe: 8.5,
      },
      {
        id: "2",
        exerciseName: "Bankdrücken",
        loggedAt: new Date("2026-11-28T10:03:00.000Z"),
        weight: 78,
        reps: 5,
        rpe: 9,
      },
      {
        id: "3",
        exerciseName: "Bankdrücken",
        loggedAt: new Date("2026-11-28T10:06:00.000Z"),
        weight: 78,
        reps: 5,
        rpe: 9.5,
      },
      {
        id: "4",
        exerciseName: "Seitheben mit Kurzhanteln",
        loggedAt: new Date("2026-11-28T10:20:00.000Z"),
        weight: 30,
        reps: 12,
        rpe: 8.5,
      },
    ];
    localStorage.setItem(
      "ai-sessions-v2",
      JSON.stringify({
        "2026-11-28": [
          {
            id: "c1",
            role: "coach",
            sessionId: "2026-11-28",
            timestamp: "2026-11-28T09:50:00.000Z",
            logsCount: 0,
            content: JSON.stringify({
              coachMessage: "Bench today",
              recommendedWorkout: [
                {
                  exerciseName: "Bankdrücken",
                  targetSets: 3,
                  targetMetric: "reps",
                  targetRepsMin: 6,
                  targetRepsMax: 10,
                  loadType: "external",
                  targetWeightKg: 78,
                  targetRpe: 8.5,
                },
              ],
            }),
          },
        ],
      }),
    );

    const insights = calculateTrainingInsights(logs, now);
    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        insights,
        exerciseLogs: logs,
      }),
      undefined,
      now,
    );

    expect(dto.insights.e1rm.Bankdrücken?.progression).toMatchObject({
      action: "hold",
      reasonCode: "floor_breach_hold",
      prescribedWeightKg: 78,
      allowWeightIncrease: false,
      lastReps: [6, 5, 5],
      adherence: {
        status: "missed_floor",
        prescribedWeightKg: 78,
        prescribedRepsMin: 6,
        prescribedRepsMax: 10,
      },
    });
    expect(dto.insights.e1rm["Seitheben mit Kurzhanteln"]?.progressionIncrementKg).toBe(4);
    expect(() => coachActionRequestDtoSchema.parse(dto)).not.toThrow();
  });

  it("clamps outlier sheet progression fields to satisfy coachActionRequestDtoSchema from prior TrainingDay sessions", () => {
    const now = new Date("2026-12-03T18:00:00.000Z");
    const logs = [
      {
        id: "prior-valid",
        exerciseName: "Bankdrücken",
        loggedAt: new Date("2026-11-28T10:00:00.000Z"),
        weight: 100,
        reps: 10,
        rpe: 8,
      },
      ...Array.from({ length: 24 }, (_, idx) => ({
        id: `set-${idx}`,
        exerciseName: "Bankdrücken",
        loggedAt: new Date(`2026-12-02T10:${String(idx).padStart(2, "0")}:00.000Z`),
        weight: 1200,
        reps: 250,
        rpe: 12,
      })),
    ];

    const insights = calculateTrainingInsights(logs, now);
    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        insights,
        exerciseLogs: logs,
        priorPrescriptions: {
          bankdrücken: {
            targetRepsMin: 6,
            targetRepsMax: 10,
            targetWeightKg: 1500,
            targetRpe: 3,
          },
        },
      }),
      undefined,
      now,
    );

    const prog = dto.insights.e1rm.Bankdrücken?.progression;
    expect(prog).toBeDefined();
    expect(prog?.lastReps).toHaveLength(20);
    expect(prog?.lastReps[0]).toBe(200);
    expect(prog?.lastWeightKg).toBe(1000);
    expect(prog?.lastMaxRpe).toBe(10);
    expect(prog?.targetRpe).toBe(5);
    expect(prog?.adherence.prescribedRepsMin).toBe(6);
    expect(prog?.adherence.prescribedRepsMax).toBe(10);
    expect(() => coachActionRequestDtoSchema.parse(dto)).not.toThrow();
  });

  it("excludes deload logs & deload coach prescriptions from progression and maps post-deload re-entry + check-in scalars", () => {
    const now = new Date("2026-12-03T10:00:00.000Z");
    const deloadPhase = {
      startedAt: "2026-11-24T08:00:00.000Z",
      endsAt: "2026-12-01T08:00:00.000Z",
      fatigueRiskScore: 4,
      triggeredBy: ["performanceDecline" as const],
    };
    const logs = [
      {
        id: "pre-1",
        exerciseName: "Bench Press",
        loggedAt: new Date("2026-11-21T10:00:00.000Z"),
        weight: 80,
        reps: 8,
        rpe: 8.5,
      },
      {
        id: "deload-1",
        exerciseName: "Bench Press",
        loggedAt: new Date("2026-11-27T10:00:00.000Z"),
        weight: 60,
        reps: 8,
        rpe: 6,
        isDeload: true,
      },
    ];

    localStorage.setItem(
      "ai-sessions-v2",
      JSON.stringify({
        "2026-11-21": [
          {
            id: "c-pre",
            role: "coach",
            sessionId: "2026-11-21",
            timestamp: "2026-11-21T09:50:00.000Z",
            logsCount: 0,
            content: JSON.stringify({
              coachMessage: "Pre",
              recommendedWorkout: [
                {
                  exerciseName: "Bench Press",
                  targetSets: 3,
                  targetMetric: "reps",
                  targetRepsMin: 6,
                  targetRepsMax: 10,
                  loadType: "external",
                  targetWeightKg: 80,
                  targetRpe: 8.5,
                },
              ],
            }),
          },
        ],
        "2026-11-27": [
          {
            id: "c-deload",
            role: "coach",
            sessionId: "2026-11-27",
            timestamp: "2026-11-27T09:50:00.000Z",
            logsCount: 0,
            content: JSON.stringify({
              coachMessage: "Deload",
              recommendedWorkout: [
                {
                  exerciseName: "Bench Press",
                  targetSets: 2,
                  targetMetric: "reps",
                  targetRepsMin: 6,
                  targetRepsMax: 10,
                  loadType: "external",
                  targetWeightKg: 60,
                  targetRpe: 6.5,
                },
              ],
            }),
          },
        ],
      }),
    );

    const insights = calculateTrainingInsights(logs, now, undefined, undefined, [deloadPhase]);
    const phaseSnapshot = resolveTrainingPhaseSnapshot({
      plan: null,
      baseCompletions: [],
      deloadContext: resolveDeloadPhaseContext([deloadPhase], now),
      logs,
    });
    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        insights,
        exerciseLogs: logs,
        phaseSnapshot,
      }),
      undefined,
      now,
    );

    expect(dto.insights.isInPostDeloadReentry).toBe(true);
    expect(dto.insights.daysSinceDeloadEnd).toBe(2);
    expect(dto.insights.fatigue.activeWeeks).toBe(0);
    expect(dto.insights.e1rm["Bench Press"]?.progression).toMatchObject({
      reasonCode: "post_deload_reentry",
      lastWeightKg: 80,
      targetRpe: 7.5,
      allowWeightIncrease: false,
      adherence: { status: "met", prescribedWeightKg: 80 },
    });
    expect(dto.recentLogs[0]?.isDeload).toBeUndefined();
    expect(dto.recentLogs[1]?.isDeload).toBe(true);
    expect(() => coachActionRequestDtoSchema.parse(dto)).not.toThrow();
  });

  it("uses pause-aware currentWeekNumber and wraps nextUncompletedSessionKey when full plan completes during active deload", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const plan = TrainingPlan.create("2026-12-01T10:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Einheit 1",
        focusDescription: "Upper",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
      {
        weekNumber: 2,
        sessionLabel: "Einheit 2",
        focusDescription: "Lower",
        exercises: [
          {
            exerciseName: "Squat",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
    ]);
    const activePhase = {
      startedAt: "2026-12-10T08:00:00.000Z",
      endsAt: "2026-12-24T08:00:00.000Z",
      fatigueRiskScore: 3,
      triggeredBy: ["manual" as const],
    };
    const insights = calculateTrainingInsights([], now, undefined, undefined, [activePhase]);
    const phaseSnapshot = resolveTrainingPhaseSnapshot({
      plan,
      baseCompletions: [
        {
          sessionId: "W1-S1",
          completedTrainingDay: "2026-12-03",
          completedAt: "2026-12-03T10:00:00.000Z",
          source: "auto",
        },
        {
          sessionId: "W2-S1",
          completedTrainingDay: "2026-12-08",
          completedAt: "2026-12-08T10:00:00.000Z",
          source: "auto",
        },
      ],
      deloadContext: resolveDeloadPhaseContext([activePhase], now),
      logs: [],
    });
    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        insights,
        activePlan: plan,
        phaseSnapshot,
      }),
      undefined,
      now,
    );

    // Progress-derived week number follows wrapped active session (W1-S1 -> Week 1)
    expect(dto.activePlan?.currentWeekNumber).toBe(1);
    // All sessions done during active deload -> wraps cleanly to session 0 (W1-S1)
    expect(dto.activePlan?.nextUncompletedSessionKey).toBe("W1-S1");
  });

  it("populates progression for weighted timed/distance exercises during active deload and normal training", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const preDeloadAt = new Date("2026-12-08T10:00:00.000Z");
    const activePhase = {
      startedAt: "2026-12-10T08:00:00.000Z",
      endsAt: "2026-12-24T08:00:00.000Z",
      fatigueRiskScore: 4,
      triggeredBy: ["manual" as const],
    };
    const logs = [
      {
        id: "plank-1",
        exerciseName: "Weighted Plank",
        weight: 20,
        duration: 60,
        rpe: 8.5,
        loggedAt: preDeloadAt,
      },
    ];
    const plan = TrainingPlan.create("2026-12-01T10:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Core",
        focusDescription: "Core stability",
        exercises: [
          {
            exerciseName: "Weighted Plank",
            targetSets: 3,
            targetDurationSeconds: 60,
            loadType: "external",
            targetWeightKg: 15,
          },
        ],
      },
    ]);

    const deloadInsights = calculateTrainingInsights(logs, now, undefined, undefined, [
      activePhase,
    ]);
    const deloadDto = buildCoachActionRequestDto(
      createBaseRequest({
        insights: deloadInsights,
        exerciseLogs: logs,
        activePlan: plan,
        phaseSnapshot: resolveTrainingPhaseSnapshot({
          plan,
          baseCompletions: [],
          deloadContext: resolveDeloadPhaseContext([activePhase], now),
          logs,
        }),
      }),
      undefined,
      now,
    );

    expect(deloadDto.insights.e1rm["Weighted Plank"]?.progression).toMatchObject({
      action: "deload",
      reasonCode: "active_deload",
      lastWeightKg: 20,
      lastReps: [],
      prescribedWeightKg: 17.5,
      targetRpe: 6.5,
      allowWeightIncrease: false,
    });
    expect(() => coachActionRequestDtoSchema.parse(deloadDto)).not.toThrow();

    const normalInsights = calculateTrainingInsights(logs, now);
    const normalDto = buildCoachActionRequestDto(
      createBaseRequest({
        insights: normalInsights,
        exerciseLogs: logs,
        activePlan: plan,
      }),
      undefined,
      now,
    );

    expect(normalDto.insights.e1rm["Weighted Plank"]?.progression).toMatchObject({
      action: "hold",
      reasonCode: "working_within_range",
      lastWeightKg: 20,
      lastReps: [],
      prescribedWeightKg: 20,
      allowWeightIncrease: true,
    });
    expect(() => coachActionRequestDtoSchema.parse(normalDto)).not.toThrow();
  });

  it("ignores active session boundary during active deload so Coach matches PlanTab when deload starts <45m after a pre-deload set", () => {
    const preDeloadAt = new Date("2026-12-17T09:50:00.000Z");
    const deloadStart = new Date("2026-12-17T10:00:00.000Z");
    const deloadEnd = new Date("2026-12-24T10:00:00.000Z");
    const activePhase = {
      startedAt: deloadStart.toISOString(),
      endsAt: deloadEnd.toISOString(),
      fatigueRiskScore: 4,
      triggeredBy: ["manual" as const],
    };
    const logs = [
      {
        id: "bench-pre",
        exerciseName: "Bench Press",
        weight: 110,
        reps: 8,
        rpe: 8.5,
        loggedAt: preDeloadAt,
      },
    ];

    const insights = calculateTrainingInsights(logs, deloadStart, undefined, undefined, [
      activePhase,
    ]);
    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        insights,
        exerciseLogs: logs,
        phaseSnapshot: resolveTrainingPhaseSnapshot({
          plan: null,
          baseCompletions: [],
          deloadContext: resolveDeloadPhaseContext([activePhase], deloadStart),
          logs,
        }),
      }),
      undefined,
      deloadStart,
    );

    expect(dto.insights.e1rm["Bench Press"]?.progression).toMatchObject({
      action: "deload",
      lastWeightKg: 110,
      prescribedWeightKg: 100,
    });
    expect(dto.workoutPhase).toBe("planning");
    expect(dto.workoutStatus).toBe("Not started");
    expect(dto.sessionStartBoundaryMs).toBeGreaterThanOrEqual(deloadStart.getTime());
  });

  it("populates progression for high-rep (>20 reps) weighted exercises omitted from e1rm calculation", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const preDeloadAt = new Date("2026-12-08T10:00:00.000Z");
    const activePhase = {
      startedAt: "2026-12-10T08:00:00.000Z",
      endsAt: "2026-12-24T08:00:00.000Z",
      fatigueRiskScore: 4,
      triggeredBy: ["manual" as const],
    };
    const logs = [
      {
        id: "calf-1",
        exerciseName: "Calf Raises",
        weight: 60,
        reps: 25,
        rpe: 8.5,
        loggedAt: preDeloadAt,
      },
    ];

    const insights = calculateTrainingInsights(logs, now, undefined, undefined, [activePhase]);
    // Verify >20 reps is not in raw e1rm
    expect(insights.e1rm["Calf Raises"]).toBeUndefined();

    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        insights,
        exerciseLogs: logs,
        phaseSnapshot: resolveTrainingPhaseSnapshot({
          plan: null,
          baseCompletions: [],
          deloadContext: resolveDeloadPhaseContext([activePhase], now),
          logs,
        }),
      }),
      undefined,
      now,
    );

    expect(dto.insights.e1rm["Calf Raises"]?.progression).toMatchObject({
      action: "deload",
      lastWeightKg: 60,
      lastReps: [25],
      prescribedWeightKg: 55,
      targetRpe: 6.5,
      allowWeightIncrease: false,
    });
    expect(() => coachActionRequestDtoSchema.parse(dto)).not.toThrow();
  });

  it("emits W{w}-S{n} session IDs, sessionSelection (default/swapped/off_plan), daysSinceLastLog (>90d), and passes trainingDayIso to extractPriorPrescriptions", () => {
    const now = new Date(2026, 11, 17, 0, 15, 0); // 00:15 -> TrainingDay 2026-12-16
    const oldLog = {
      id: "old-120d",
      exerciseName: "Bench Press",
      weight: 80,
      reps: 8,
      rpe: 8,
      loggedAt: new Date(now.getTime() - 120 * 86_400_000),
    };
    const plan = TrainingPlan.create("2026-08-01T08:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Push",
        focusDescription: "Chest",
        exercises: [
          {
            exerciseName: "Bench Press",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
      {
        weekNumber: 1,
        sessionLabel: "Pull",
        focusDescription: "Back",
        exercises: [
          {
            exerciseName: "Barbell Row",
            targetSets: 3,
            targetMetric: "reps",
            targetRepsMin: 8,
            targetRepsMax: 8,
          },
        ],
      },
    ]);

    // Seed a late-night prescription from 23:30 on 2026-12-16 (same TrainingDay as 00:15 on 2026-12-17)
    localStorage.setItem(
      "ai-sessions-v2",
      JSON.stringify({
        "2026-12-16": [
          {
            id: "late-coach",
            role: "coach",
            sessionId: "2026-12-16",
            timestamp: new Date(2026, 11, 16, 23, 30, 0).toISOString(),
            logsCount: 0,
            content: JSON.stringify({
              coachMessage: "Late bench",
              recommendedWorkout: [
                {
                  exerciseName: "Bench Press",
                  targetSets: 3,
                  targetMetric: "reps",
                  targetRepsMin: 8,
                  targetRepsMax: 8,
                  loadType: "external",
                  targetWeightKg: 95,
                },
              ],
            }),
          },
        ],
      }),
    );

    try {
      const deloadContext = resolveDeloadPhaseContext([], now);

      // Swapped to W1-S2
      const swappedSnapshot = resolveTrainingPhaseSnapshot({
        plan,
        baseCompletions: [],
        dailySelection: {
          kind: "planned",
          sessionId: "W1-S2",
          trainingDay: "2026-12-16",
          planCreatedAt: plan.createdAt,
          selectedAt: new Date(2026, 11, 16, 23, 0, 0).toISOString(),
        },
        deloadContext,
        logs: [oldLog],
      });

      const swappedDto = buildCoachActionRequestDto(
        createBaseRequest({
          activePlan: plan,
          exerciseLogs: [oldLog],
          phaseSnapshot: swappedSnapshot,
        }),
        {},
        now,
      );

      expect(swappedDto.sessionSelection).toBe("swapped");
      expect(swappedDto.daysSinceLastLog).toBe(120);
      expect(swappedDto.recentLogs).toEqual([]); // >90d truncated, yet daysSinceLastLog preserves 120!
      expect(swappedDto.activePlan?.sessions.map((s) => s.id)).toEqual(["W1-S1", "W1-S2"]);
      expect(swappedDto.activePlan?.nextUncompletedSessionKey).toBe("W1-S2");
      // Late-night 2026-12-16 card must NOT leak into prior prescription adherence at 00:15 on 2026-12-17
      expect(
        swappedDto.insights.e1rm["Bench Press"]?.progression?.adherence.prescribedWeightKg,
      ).toBeUndefined();
      expect(() => coachActionRequestDtoSchema.parse(swappedDto)).not.toThrow();

      // Off-plan mode omits nextUncompletedSessionKey
      const offPlanSnapshot = resolveTrainingPhaseSnapshot({
        plan,
        baseCompletions: [],
        dailySelection: {
          kind: "off_plan",
          trainingDay: "2026-12-16",
          planCreatedAt: plan.createdAt,
          selectedAt: new Date(2026, 11, 16, 23, 5, 0).toISOString(),
        },
        deloadContext,
        logs: [oldLog],
      });
      const offPlanDto = buildCoachActionRequestDto(
        createBaseRequest({
          activePlan: plan,
          exerciseLogs: [oldLog],
          phaseSnapshot: offPlanSnapshot,
        }),
        {},
        now,
      );
      expect(offPlanDto.sessionSelection).toBe("off_plan");
      expect(offPlanDto.activePlan?.nextUncompletedSessionKey).toBeUndefined();
      expect(() => coachActionRequestDtoSchema.parse(offPlanDto)).not.toThrow();
    } finally {
      localStorage.removeItem("ai-sessions-v2");
    }
  });

  it("forwards normalized musclePriorities and muscle isTrendOverridden in buildCoachActionRequestDto", () => {
    const baseInsights = createBaseRequest().insights;
    const dto = buildCoachActionRequestDto(
      createBaseRequest({
        userProfile: {
          workoutDaysPerWeek: 3,
          workoutDurationMinutes: 45,
          musclePriorities: {
            Chest: "focus",
            Lats: "focus",
            Quads: "maintain",
            Hamstrings: "maintain",
          },
        },
        insights: {
          ...baseInsights,
          muscleGroups: {
            Chest: {
              sets: 7.9,
              directSets: 7.9,
              isoWeekSets: 6,
              isoWeekDirectSets: 6,
              landmark: "at_MEV",
              resolvedLandmarks: { mv: 4, mev: 8, mavLow: 12, mavHigh: 18, mrv: 22 },
              isTrendOverridden: true,
              frequencyPerWeek: 2,
              hoursSinceLastTrained: 48,
              recoveryHours: 48,
              recoveryReady: true,
              trendStatus: "improving",
              volumeTrend: "flat",
            },
          },
        },
      }),
    );

    expect(dto.userProfile.musclePriorities).toEqual({
      Chest: "focus",
      Lats: "focus",
      Quads: "maintain",
      Hamstrings: "maintain",
    });
    expect(dto.insights.muscleGroups.Chest?.isTrendOverridden).toBe(true);
    expect(() => coachActionRequestDtoSchema.parse(dto)).not.toThrow();
  });

  it("forwards latest unapplied pending PlanProposal as pendingProposal in execution DTO and omits once applied or in planning mode", () => {
    const draftPlan = {
      cycleWeeks: 2,
      sessions: [
        {
          weekNumber: 1,
          sessionLabel: "Tag 1 — Brust",
          focusDescription: "Brust Fokus",
          sessionFocus: "upper" as const,
          exercises: [
            {
              exerciseName: "Schrägbankdrücken Kurzhanteln",
              targetSets: 4,
              targetMetric: "reps",
              targetRepsMin: 6,
              targetRepsMax: 10,
              restSeconds: 75,
              supersetId: "A",
              primaryMuscle: "Chest",
              movementPattern: "compound_push" as const,
              equipmentType: "dumbbell" as const,
              loadType: "external" as const,
              targetWeightKg: 64,
            },
          ],
        },
      ],
    };

    const existingActivePlan = TrainingPlan.create("2026-11-01T08:00:00.000Z", 2, [
      {
        weekNumber: 1,
        sessionLabel: "Old Push",
        focusDescription: "Chest",
        exercises: [{ exerciseName: "Bench Press", targetSets: 3, primaryMuscle: "Chest" }],
      },
    ]);

    const pendingDto = buildCoachActionRequestDto(
      createBaseRequest({
        mode: "execution",
        activePlan: existingActivePlan,
        question: "Mach daraus bitte 3 Sätze statt 4",
        previousMessages: [
          {
            id: "c-prop",
            role: "coach",
            content: JSON.stringify({ coachMessage: "Entwurf", trainingPlan: draftPlan }),
            timestamp: "2026-11-15T10:00:00.000Z",
            sessionId: "2026-11-15",
            logsCount: 0,
          },
        ],
      }),
    );
    expect(pendingDto.pendingProposal?.sessions[0]?.sessionLabel).toBe("Tag 1 — Brust");
    expect(pendingDto.pendingProposal?.sessions[0]?.exercises[0]?.movementPattern).toBe(
      "compound_push",
    );
    expect(() => coachActionRequestDtoSchema.parse(pendingDto)).not.toThrow();

    // Once applied, pendingProposal is omitted
    const appliedDto = buildCoachActionRequestDto(
      createBaseRequest({
        mode: "execution",
        activePlan: existingActivePlan,
        question: "Wie schwer heute?",
        previousMessages: [
          {
            id: "c-prop",
            role: "coach",
            content: JSON.stringify({ coachMessage: "Entwurf", trainingPlan: draftPlan }),
            timestamp: "2026-11-15T10:00:00.000Z",
            sessionId: "2026-11-15",
            logsCount: 0,
            planProposalAppliedAt: "2026-11-15T10:02:00.000Z",
          },
        ],
      }),
    );
    expect(appliedDto.pendingProposal).toBeUndefined();
  });
});
