import { describe, expect, it } from "vitest";
import {
  buildTrainingPlanSummary,
  extractDeloadProposalFromMessageContent,
  extractTrainingPlanFromMessageContent,
  findLatestPendingPlanProposal,
  isWorkoutSupersededByPlanAdoption,
  resolveDeloadProposalStatus,
  resolvePlanProposalStatus,
} from "./planProposal";
import type { CoachingAdvice, CoachingMessage } from "./types";

const samplePlan: NonNullable<CoachingAdvice["trainingPlan"]> = {
  cycleWeeks: 2,
  sessions: [
    {
      weekNumber: 1,
      sessionLabel: "Tag 1 — Brust & Rücken",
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
          secondaryMuscles: [{ muscleGroup: "Triceps", contribution: 0.5 }],
          movementPattern: "compound_push" as const,
          equipmentType: "dumbbell" as const,
          loadType: "external" as const,
          targetWeightKg: 64,
        },
        {
          exerciseName: "Klimmzüge",
          targetSets: 4,
          targetMetric: "reps",
          targetRepsMin: 6,
          targetRepsMax: 10,
          restSeconds: 75,
          supersetId: "A",
          primaryMuscle: "Lats",
          secondaryMuscles: [{ muscleGroup: "Biceps", contribution: 0.5 }],
          movementPattern: "compound_pull" as const,
          equipmentType: "bodyweight" as const,
          loadType: "bodyweight" as const,
        },
        {
          exerciseName: "Bulgarian Split Squat",
          targetSets: 3,
          targetMetric: "reps",
          targetRepsMin: 8,
          targetRepsMax: 12,
          restSeconds: 90,
          primaryMuscle: "Quads",
          movementPattern: "compound_squat" as const,
          equipmentType: "dumbbell" as const,
          loadType: "external" as const,
          targetWeightKg: 52,
          isUnilateral: true,
        },
      ],
    },
    {
      weekNumber: 2,
      sessionLabel: "Tag 1 — Brust & Rücken (W2)",
      focusDescription: "Progressive Überlastung",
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
          targetWeightKg: 66,
        },
        {
          exerciseName: "Klimmzüge",
          targetSets: 4,
          targetMetric: "reps",
          targetRepsMin: 6,
          targetRepsMax: 10,
          restSeconds: 75,
          supersetId: "A",
          primaryMuscle: "Lats",
          movementPattern: "compound_pull" as const,
          equipmentType: "bodyweight" as const,
          loadType: "bodyweight" as const,
        },
      ],
    },
  ],
};

function makeCoachMessage(
  id: string,
  timestamp: string,
  plan?: typeof samplePlan,
  planProposalAppliedAt?: string,
): CoachingMessage {
  return {
    id,
    role: "coach",
    content: JSON.stringify({
      coachMessage: `Msg ${id}`,
      ...(plan ? { trainingPlan: plan } : {}),
    }),
    sessionId: "2026-12-30",
    timestamp,
    logsCount: 0,
    ...(planProposalAppliedAt ? { planProposalAppliedAt } : {}),
  };
}

describe("planProposal domain logic", () => {
  it("resolves pending, applied, and superseded states deterministically across reloads", () => {
    const firstProposal = makeCoachMessage("c1", "2026-12-30T10:00:00.000Z", samplePlan);
    const followUpChat = makeCoachMessage("c2", "2026-12-30T10:02:00.000Z");
    const newerProposal = makeCoachMessage("c3", "2026-12-30T10:05:00.000Z", samplePlan);

    // Single unapplied proposal is pending even after plain chat follow-ups
    expect(
      resolvePlanProposalStatus(
        firstProposal,
        [firstProposal, followUpChat],
        "2026-12-20T08:00:00.000Z",
      ),
    ).toBe("pending");
    expect(
      findLatestPendingPlanProposal([firstProposal, followUpChat], "2026-12-20T08:00:00.000Z"),
    ).toEqual(samplePlan);

    // A newer proposal supersedes the older unapplied one
    expect(
      resolvePlanProposalStatus(
        firstProposal,
        [firstProposal, followUpChat, newerProposal],
        "2026-12-20T08:00:00.000Z",
      ),
    ).toBe("superseded");
    expect(
      resolvePlanProposalStatus(
        newerProposal,
        [firstProposal, followUpChat, newerProposal],
        "2026-12-20T08:00:00.000Z",
      ),
    ).toBe("pending");

    // A newer activePlanCreatedAt (e.g. PlanTab regeneration) supersedes older unapplied proposals
    expect(
      resolvePlanProposalStatus(newerProposal, [newerProposal], "2026-12-30T10:10:00.000Z"),
    ).toBe("superseded");
    expect(findLatestPendingPlanProposal([newerProposal], "2026-12-30T10:10:00.000Z")).toBeNull();

    // Persisted planProposalAppliedAt always resolves to "applied" even if activePlan later changed
    const appliedProposal = makeCoachMessage(
      "c4",
      "2026-12-30T10:05:00.000Z",
      samplePlan,
      "2026-12-30T10:06:00.000Z",
    );
    expect(
      resolvePlanProposalStatus(appliedProposal, [appliedProposal], "2026-12-31T08:00:00.000Z"),
    ).toBe("applied");
    expect(findLatestPendingPlanProposal([appliedProposal])).toBeNull();
  });

  it("rejects legacy unstructured trainingPlan JSON missing sessionFocus/movementPattern/equipmentType", () => {
    const legacyJson = JSON.stringify({
      coachMessage: "Old plan",
      trainingPlan: {
        cycleWeeks: 2,
        sessions: [
          {
            weekNumber: 1,
            sessionLabel: "Legacy Day 1",
            focusDescription: "Push",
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
        ],
      },
    });
    expect(extractTrainingPlanFromMessageContent(legacyJson)).toBeNull();
  });

  it("builds compact summary with Week 1 durations, superset indicator, and priority-first weekly volume", () => {
    const summaryWithPriorities = buildTrainingPlanSummary(samplePlan, {
      musclePriorities: { Chest: "focus", Quads: "maintain", Hamstrings: "maintain" },
      sessionMinsHint: 45,
    });

    expect(summaryWithPriorities.cycleWeeks).toBe(2);
    expect(summaryWithPriorities.sessionsPerWeek).toBe(1);
    expect(summaryWithPriorities.minSessionMinutes).toBeGreaterThan(15);
    expect(summaryWithPriorities.minSessionMinutes).toBe(summaryWithPriorities.maxSessionMinutes);
    expect(summaryWithPriorities.week1Sessions).toEqual([
      {
        id: "W1-S1",
        weekNumber: 1,
        sessionLabel: "Tag 1 — Brust & Rücken",
        estimatedMinutes: summaryWithPriorities.minSessionMinutes,
        exerciseCount: 3,
        hasSupersets: true,
      },
    ]);
    // Focus & maintain priorities appear first in order (including 0-set gaps like Hamstrings),
    // averaged across distinct cycle weeks (Quads: 3 in W1 + 0 in W2 => 1.5/wk)
    expect(
      summaryWithPriorities.weeklyVolumePreview.map((m) => [m.muscle, m.priority, m.directSets]),
    ).toEqual([
      ["Chest", "focus", 4],
      ["Quads", "maintain", 1.5],
      ["Hamstrings", "maintain", 0],
    ]);
    expect(summaryWithPriorities.totalWeeklyDirectSets).toBe(9.5);

    // Without priorities, falls back to top 4 trained muscles sorted by direct/effective sets
    const summaryNoPriorities = buildTrainingPlanSummary(samplePlan);
    expect(summaryNoPriorities.weeklyVolumePreview.length).toBeLessThanOrEqual(4);
    expect(summaryNoPriorities.weeklyVolumePreview[0]?.muscle).toBe("Chest");
  });

  it("supersedes older recommendedWorkouts on plan adoption while preserving self (planning) and newer tweaks", () => {
    const earlierCard = makeCoachMessage("m1", "2026-12-30T09:00:00.000Z");
    const adoptedProposal = makeCoachMessage(
      "m2",
      "2026-12-30T10:00:00.000Z",
      samplePlan,
      "2026-12-30T10:05:00.000Z",
    );
    const laterTweak = makeCoachMessage("m3", "2026-12-30T10:15:00.000Z");
    const messages = [earlierCard, adoptedProposal, laterTweak];

    expect(isWorkoutSupersededByPlanAdoption(messages, 0)).toBe(true);
    // Adopted message itself (e.g. planning-mode reply with both trainingPlan & recommendedWorkout) is NOT self-superseded
    expect(isWorkoutSupersededByPlanAdoption(messages, 1)).toBe(false);
    expect(isWorkoutSupersededByPlanAdoption(messages, 2)).toBe(false);

    // Adopting an older proposal AFTER an intermediate message supersedes the intermediate message too
    const lateReAdoption = makeCoachMessage(
      "m0",
      "2026-12-30T08:00:00.000Z",
      samplePlan,
      "2026-12-30T10:20:00.000Z",
    );
    const reAdoptedTimeline = [lateReAdoption, earlierCard, laterTweak];
    expect(isWorkoutSupersededByPlanAdoption(reAdoptedTimeline, 0)).toBe(false);
    expect(isWorkoutSupersededByPlanAdoption(reAdoptedTimeline, 1)).toBe(true);
    expect(isWorkoutSupersededByPlanAdoption(reAdoptedTimeline, 2)).toBe(true);
  });

  it("resolves DeloadProposal pending, accepted, and cancel-safe superseded states", () => {
    const first: CoachingMessage = {
      id: "d1",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Consider a deload.",
        deloadProposal: { reason: "High fatigue." },
      }),
      sessionId: "2026-12-30",
      timestamp: "2026-12-30T09:00:00.000Z",
      logsCount: 0,
    };
    const second: CoachingMessage = {
      id: "d2",
      role: "coach",
      content: JSON.stringify({
        coachMessage: "Updated deload suggestion.",
        deloadProposal: { reason: "6 weeks straight." },
      }),
      sessionId: "2026-12-30",
      timestamp: "2026-12-30T10:00:00.000Z",
      logsCount: 0,
    };

    expect(extractDeloadProposalFromMessageContent(first.content)).toEqual({
      reason: "High fatigue.",
    });
    expect(resolveDeloadProposalStatus(first, [first], [], false)).toBe("pending");
    expect(resolveDeloadProposalStatus(first, [first, second], [], false)).toBe("superseded");
    expect(resolveDeloadProposalStatus(second, [first, second], [], false)).toBe("pending");
    // Active deload supersedes unaccepted proposals
    expect(resolveDeloadProposalStatus(second, [second], [], true)).toBe("superseded");
    // A deload started (and even later canceled) at startedAt >= message.timestamp permanently supersedes it
    expect(
      resolveDeloadProposalStatus(
        second,
        [second],
        [{ startedAt: "2026-12-30T10:05:00.000Z" }],
        false,
      ),
    ).toBe("superseded");
    // Earlier historical deloads do NOT supersede a newer proposal
    expect(
      resolveDeloadProposalStatus(
        second,
        [second],
        [{ startedAt: "2026-12-01T10:00:00.000Z" }],
        false,
      ),
    ).toBe("pending");
    // Accepted proposal stays accepted permanently
    expect(
      resolveDeloadProposalStatus(
        { ...second, deloadProposalAcceptedAt: "2026-12-30T10:01:00.000Z" },
        [second],
        [{ startedAt: "2026-12-30T10:01:00.000Z" }],
        true,
      ),
    ).toBe("accepted");
  });
});
