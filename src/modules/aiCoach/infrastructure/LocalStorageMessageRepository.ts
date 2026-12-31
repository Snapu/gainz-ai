import { err, ok, Result, type Result as ResultType } from "neverthrow";
import { isoDateString } from "@/modules/sharedKernel/domain";
import type { CoachingMessage } from "../domain";

const STORAGE_KEY = "ai-sessions-v2";
const LEGACY_SESSIONS_KEY = "ai-sessions-v1";
const LEGACY_STORAGE_KEY_PREFIX = "ai-messages-";
const PENDING_REQUEST_STORAGE_KEY = "ai-coach:pending-request-v2";
const LEGACY_PENDING_REQUEST_KEY = "ai-coach:pending-request";
// Match plan cycle length so messages survive the full 2-week mesocycle.
// Plan-scoped session IDs (plan-YYYY-MM-DD) need this to stay alive for 28 days.
const MAX_SESSION_AGE_DAYS = 28;

export function extractDateFromSessionId(sessionId: string): string {
  return sessionId.startsWith("plan-") ? sessionId.slice(5) : sessionId;
}

type SessionsMap = Record<string, CoachingMessage[]>;

function getSessionsMap(): ResultType<SessionsMap, "load-failed"> {
  return Result.fromThrowable(
    () => {
      localStorage.removeItem(LEGACY_SESSIONS_KEY);
      localStorage.removeItem(LEGACY_PENDING_REQUEST_KEY);
      return localStorage.getItem(STORAGE_KEY);
    },
    () => "load-failed" as const,
  )().andThen((stored) => {
    if (!stored) return ok({});
    return Result.fromThrowable(
      (data: string): unknown => JSON.parse(data),
      () => "load-failed" as const,
    )(stored).andThen((parsed) =>
      parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? ok(parsed as SessionsMap)
        : err("load-failed" as const),
    );
  });
}

function saveSessionsMap(sessionsMap: SessionsMap): ResultType<void, "save-failed"> {
  return Result.fromThrowable(
    () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessionsMap));
    },
    () => "save-failed" as const,
  )();
}

export class LocalStorageMessageRepository {
  public loadAllSessions(): ResultType<SessionsMap, "load-failed"> {
    return getSessionsMap();
  }

  public loadMessages(sessionId: string): ResultType<CoachingMessage[], "load-failed"> {
    return getSessionsMap().map((sessionsMap) => {
      const sessionMessages = sessionsMap[sessionId];
      if (!sessionMessages || !Array.isArray(sessionMessages)) return [];
      return sessionMessages;
    });
  }

  public saveMessages(
    sessionId: string,
    messages: CoachingMessage[],
  ): ResultType<void, "save-failed"> {
    return getSessionsMap()
      .mapErr(() => "save-failed" as const)
      .andThen((sessionsMap) => {
        sessionsMap[sessionId] = messages;
        return saveSessionsMap(sessionsMap);
      });
  }

  public removeMessages(sessionId: string): void {
    getSessionsMap().andTee((sessionsMap) => {
      delete sessionsMap[sessionId];
      saveSessionsMap(sessionsMap);
    });
  }

  public clearAllSessions(): void {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(LEGACY_SESSIONS_KEY);
    localStorage.removeItem(PENDING_REQUEST_STORAGE_KEY);
    localStorage.removeItem(LEGACY_PENDING_REQUEST_KEY);
  }

  public cleanOldSessions(): void {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - MAX_SESSION_AGE_DAYS);
    const cutoffIsoString = isoDateString(cutoffDate);

    getSessionsMap().andTee((sessionsMap) => {
      let hasChanges = false;
      for (const sessionId of Object.keys(sessionsMap)) {
        // Extract the date portion from both "2026-06-04" and "plan-2026-06-04" formats
        const dateStr = extractDateFromSessionId(sessionId);
        if (dateStr < cutoffIsoString) {
          delete sessionsMap[sessionId];
          hasChanges = true;
        }
      }

      if (hasChanges) {
        saveSessionsMap(sessionsMap);
      }
    });

    // Remove legacy keys
    const legacyKeysToRemove: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(LEGACY_STORAGE_KEY_PREFIX)) {
        legacyKeysToRemove.push(key);
      }
    }

    for (const key of legacyKeysToRemove) {
      localStorage.removeItem(key);
    }
  }
}
