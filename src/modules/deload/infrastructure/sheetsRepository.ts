import * as Sentry from "@sentry/vue";
import type { GoogleSpreadsheet } from "google-spreadsheet";
import { ResultAsync } from "neverthrow";
import type { DeloadPhaseRepository } from "@/modules/deload/application";
import {
  ensureSheetHeaders,
  getOrCreateSheet,
  isAuthError,
} from "@/modules/platform/infrastructure";
import { type FatigueTriggerId, isFatigueTriggerId } from "@/modules/sharedKernel/domain";
import type { DeloadPhase } from "../domain/types";

const SHEET_NAME = "DeloadPhase";
const HEADERS = ["startedAt", "endsAt", "fatigueRiskScore", "triggeredBy", "canceledAt"] as const;

type DeloadPhaseLoadError = "load-failed" | "auth-failed";
type DeloadPhaseSaveError = "save-failed" | "auth-failed";

function deserialize(raw: Record<string, string>): DeloadPhase | null {
  const { startedAt, endsAt, fatigueRiskScore, triggeredBy, canceledAt } = raw;
  if (!startedAt || !endsAt) return null;

  const score = parseFloat(fatigueRiskScore ?? "0");
  const triggers = (triggeredBy ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t): t is FatigueTriggerId => isFatigueTriggerId(t));

  return {
    startedAt,
    endsAt,
    fatigueRiskScore: Number.isNaN(score) ? 0 : score,
    triggeredBy: triggers,
    canceledAt: canceledAt || undefined,
  };
}

function serialize(phase: DeloadPhase): Record<string, string> {
  return {
    startedAt: phase.startedAt,
    endsAt: phase.endsAt,
    fatigueRiskScore: String(phase.fatigueRiskScore),
    triggeredBy: phase.triggeredBy.join(","),
    canceledAt: phase.canceledAt ?? "",
  };
}

function mapLoadError(error: unknown): DeloadPhaseLoadError {
  if (isAuthError(error)) return "auth-failed";
  Sentry.captureException(error, { tags: { scope: "deload-phase-sheet", feature: "load" } });
  return "load-failed";
}

function mapSaveError(error: unknown): DeloadPhaseSaveError {
  if (isAuthError(error)) return "auth-failed";
  Sentry.captureException(error, { tags: { scope: "deload-phase-sheet", feature: "save" } });
  return "save-failed";
}

export function loadDeloadPhaseInfra(
  doc: GoogleSpreadsheet,
): ResultAsync<DeloadPhase[], DeloadPhaseLoadError> {
  return ResultAsync.fromThrowable(async () => {
    const sheet = await getOrCreateSheet(doc, SHEET_NAME, HEADERS);
    await ensureSheetHeaders(sheet, HEADERS);
    const rows = await sheet.getRows();
    const phases: DeloadPhase[] = [];
    for (const row of rows) {
      const parsed = deserialize(row.toObject());
      if (parsed) phases.push(parsed);
    }
    return phases.sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime());
  }, mapLoadError)();
}

export function saveDeloadPhaseInfra(
  phase: DeloadPhase,
  doc: GoogleSpreadsheet,
): ResultAsync<void, DeloadPhaseSaveError> {
  return ResultAsync.fromThrowable(async () => {
    const sheet = await getOrCreateSheet(doc, SHEET_NAME, HEADERS);
    await ensureSheetHeaders(sheet, HEADERS);
    const rows = await sheet.getRows();
    const data = serialize(phase);

    // Upsert by startedAt from newest to oldest so edits/cancellations/extensions update in-place
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      if (!row) continue;
      if (row.toObject().startedAt === phase.startedAt) {
        row.assign(data);
        await row.save();
        return;
      }
    }

    // Overwrite legacy single blank row emitted by historical serialize(null)
    if (rows.length === 1) {
      const firstObj = rows[0]?.toObject();
      if (!firstObj?.startedAt && !firstObj?.endsAt) {
        rows[0]?.assign(data);
        await rows[0]?.save();
        return;
      }
    }

    await sheet.addRow(data);
  }, mapSaveError)();
}

export function createDeloadPhaseRepository(doc: GoogleSpreadsheet): DeloadPhaseRepository {
  return {
    load: () => loadDeloadPhaseInfra(doc),
    save: (phase) => saveDeloadPhaseInfra(phase, doc),
  };
}
