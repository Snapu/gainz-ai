import { z } from "zod";
import { cleanExerciseName, parseOptionalNumber } from "@/modules/sharedKernel/domain";

const ExerciseNameSchema = z.string().overwrite(cleanExerciseName);

const optionalNumberSchema = z.preprocess((val) => {
  // Spreadsheet locale is set to en_US, so values use period as decimal separator
  return parseOptionalNumber(val);
}, z.number().optional());

const optionalBooleanSchema = z.preprocess((val) => {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const normalized = val.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return undefined;
}, z.boolean().optional());

/**
 * Canonical schema for an exercise log entry.
 * Encapsulates domain rules: names are trimmed/normalized, numbers are optional,
 * dates are coerced to Date objects.
 */
export const ExerciseLogSchema = z.object({
  id: z.uuid(),
  exerciseName: ExerciseNameSchema,
  reps: optionalNumberSchema,
  weight: optionalNumberSchema,
  distance: optionalNumberSchema,
  duration: optionalNumberSchema,
  rpe: optionalNumberSchema,
  loggedAt: z.coerce.date(),
  isDeload: optionalBooleanSchema,
  synthetic: z.boolean().optional(),
});

export type ExerciseLog = z.infer<typeof ExerciseLogSchema>;

const ClientExerciseLogSchema = ExerciseLogSchema.extend({
  id: z.string().min(1),
  exerciseName: ExerciseNameSchema.pipe(z.string().min(1)),
});

export function isValidExerciseLogInput(log: ExerciseLog): boolean {
  return ClientExerciseLogSchema.safeParse(log).success && !Number.isNaN(log.loggedAt.getTime());
}
