import {
  type ActiveDeloadCompletionResult,
  type CyclePauseRange,
  clusterSessionLogs,
  type EvaluateSessionLog,
  evaluateActiveDeloadCompletedSessions,
  resolveActiveDeloadTodayBaseSession,
  TrainingPlan,
} from "../domain";

export {
  type ActiveDeloadCompletionResult,
  type EvaluateSessionLog,
  evaluateActiveDeloadCompletedSessions,
  resolveActiveDeloadTodayBaseSession,
};

export interface EvaluateCompletedSessionsResult {
  newCompletedSessions: Set<string>;
  hasChanged: boolean;
  isPlanFullyCompleted: boolean;
}

function groupLogsByCycleDate(
  plan: TrainingPlan,
  logs: EvaluateSessionLog[],
  referenceDate: Date,
  excludeRanges?: readonly CyclePauseRange[],
): { date: Date; logs: EvaluateSessionLog[] }[] {
  return clusterSessionLogs(logs).filter((group) =>
    plan.isInCurrentCycle(group.date, referenceDate, excludeRanges),
  );
}

function haveCompletedSessionsChanged(
  currentSessions: Set<string>,
  newSessions: Set<string>,
): boolean {
  if (newSessions.size !== currentSessions.size) return true;
  for (const key of newSessions) {
    if (!currentSessions.has(key)) return true;
  }
  return false;
}

export function evaluateCompletedSessions(
  plan: TrainingPlan,
  currentCompletedSessions: Set<string>,
  logs: EvaluateSessionLog[],
  normalizeExerciseName: (name: string) => string,
  resolveMuscle: (name: string) => string | undefined,
  referenceDate: Date = new Date(),
  excludeRanges?: readonly CyclePauseRange[],
): EvaluateCompletedSessionsResult {
  const eligibleLogs = logs.filter((log) => !log.isDeload);

  const newCompletedSessions = new Set<string>();
  const chronologicalDayGroups = groupLogsByCycleDate(
    plan,
    eligibleLogs,
    referenceDate,
    excludeRanges,
  );

  for (const { date, logs: dayLogs } of chronologicalDayGroups) {
    const satisfiedSession = plan.findSatisfiedSession(
      date,
      dayLogs,
      newCompletedSessions,
      normalizeExerciseName,
      resolveMuscle,
      excludeRanges,
    );

    if (satisfiedSession) {
      newCompletedSessions.add(
        TrainingPlan.sessionKey(satisfiedSession.weekNumber, satisfiedSession.dayOfWeek),
      );
    }
  }

  const hasChanged = haveCompletedSessionsChanged(currentCompletedSessions, newCompletedSessions);
  const isPlanFullyCompleted = hasChanged ? plan.isFullyCompleted(newCompletedSessions) : false;

  return {
    newCompletedSessions,
    hasChanged,
    isPlanFullyCompleted,
  };
}
