import { formatEntitlementPayload } from "../_shared/entitlement.ts";
import {
  type AttemptTokenUsage,
  CLASSIFICATION_MODELS,
  type GenerateWithFallbackOptions,
  generateWithFallback,
} from "../_shared/gemini.ts";
import { jsonResponse } from "../_shared/http.ts";
import { type AuthorizeAiRequestRow, formatQuotaPayload } from "../_shared/quota.ts";
import { sanitizePromptText } from "./prompt.ts";
import {
  type ClassifyActionRequestDto,
  createExerciseCleanupJsonSchema,
  type ExerciseCleanupResult,
  parseClassifyResponse,
} from "./schemas.ts";

export function buildClassifyPrompt(
  exerciseNames: readonly string[],
  muscleGroupsList: readonly string[],
): string {
  const muscleGroupsPromptList = muscleGroupsList
    .map((m) => sanitizePromptText(m).slice(0, 60))
    .filter(Boolean)
    .join(", ");
  return `You are a fitness data expert. For each exercise name in the list below, classify its biomechanical and equipment metadata:

Assign:
- primaryMuscle and any significant secondaryMuscles. Use only: ${muscleGroupsPromptList}.
- equipmentType: barbell, dumbbell, cable, machine, bodyweight, or other.
- movementPattern: compound_push, compound_pull, compound_squat, compound_hinge, isolation, core, mobility_stretch, or cardio.
- isPairedDumbbell: true ONLY when equipmentType is "dumbbell" and TWO dumbbells are held simultaneously (e.g. DB Bench Press, Lateral Raises, Bulgarian Split Squat with Dumbbells). Omit or set false for single-dumbbell lifts (Goblet Squat, Single-Arm Row, Pullover) and all non-dumbbell exercises.

Exercise names to process:
${exerciseNames.map((n, i) => `${i + 1}. ${sanitizePromptText(n).slice(0, 120)}`).join("\n")}

Important rules:
- Classify ALL exercises in the list, including locale variants (e.g. "Bankdrücken", "RDL") — assign their metadata directly, do not redirect to a canonical name.
- Never output duplicate entries.
- Muscle group, equipmentType, and movementPattern values must exactly match the allowed lists.
- Set confidence < 0.8 only when genuinely ambiguous (e.g. "Press" with no context).`;
}

export async function executeClassifyAction(
  dto: ClassifyActionRequestDto,
  geminiApiKey: string,
  authRow: AuthorizeAiRequestRow,
  generateFn: <T>(
    options: GenerateWithFallbackOptions<T>,
  ) => Promise<{ data: T; model: string }> = generateWithFallback,
  onAttemptUsage?: (usage: AttemptTokenUsage) => void,
): Promise<Response> {
  const classifyPrompt = buildClassifyPrompt(dto.exerciseNames, dto.muscleGroups);
  const result = await generateFn<ExerciseCleanupResult>({
    geminiApiKey,
    models: CLASSIFICATION_MODELS,
    contents: [{ role: "user", parts: [{ text: classifyPrompt }] }],
    responseJsonSchema: createExerciseCleanupJsonSchema(dto.muscleGroups),
    temperature: 0.1,
    thinkingConfig: { level: "minimal", includeThoughts: false },
    maxOutputTokens: 8192,
    timeoutMs: 30_000,
    parseResponse: parseClassifyResponse,
    onAttemptUsage,
  });

  return jsonResponse({
    text: JSON.stringify(result.data),
    quota: formatQuotaPayload(authRow),
    entitlement: formatEntitlementPayload(authRow),
  });
}
