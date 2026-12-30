import { isMuscleGroup, type MuscleGroup, VALID_MUSCLE_GROUPS } from "./muscleGroups";

export type MusclePriority = "focus" | "normal" | "maintain";
export type NonDefaultMusclePriority = Exclude<MusclePriority, "normal">;
export type MusclePriorities = Partial<Record<MuscleGroup, NonDefaultMusclePriority>>;

export const MAX_FOCUS_MUSCLES = 3;
export const MAX_MAINTAIN_MUSCLES = 6;

export const MUSCLE_GROUPS_ORDERED: readonly MuscleGroup[] = Array.from(VALID_MUSCLE_GROUPS);

export const LEGS_MAINTAIN_PRESET_MUSCLES: readonly MuscleGroup[] = [
  "Quads",
  "Hamstrings",
  "Glutes",
];

const CANONICAL_MUSCLE_BY_LOWER = new Map<string, MuscleGroup>(
  MUSCLE_GROUPS_ORDERED.map((muscle) => [muscle.toLowerCase(), muscle]),
);

function resolveCanonicalMuscleGroup(raw: unknown): MuscleGroup | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isMuscleGroup(trimmed)) return trimmed;
  return CANONICAL_MUSCLE_BY_LOWER.get(trimmed.toLowerCase()) ?? null;
}

function parsePriorityValue(raw: unknown): NonDefaultMusclePriority | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  if (lower === "focus" || lower === "maintain") return lower;
  return null;
}

function parseMuscleList(raw: unknown): MuscleGroup[] {
  const items = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const unique: MuscleGroup[] = [];
  const seen = new Set<MuscleGroup>();
  for (const item of items) {
    const muscle = resolveCanonicalMuscleGroup(item);
    if (!muscle || seen.has(muscle)) continue;
    seen.add(muscle);
    unique.push(muscle);
  }
  return unique;
}

function addPriorityEntry(
  result: MusclePriorities,
  counts: { focus: number; maintain: number },
  muscle: MuscleGroup,
  priority: NonDefaultMusclePriority,
): void {
  if (result[muscle] !== undefined) return;
  const cap = priority === "focus" ? MAX_FOCUS_MUSCLES : MAX_MAINTAIN_MUSCLES;
  if (counts[priority] >= cap) return;
  counts[priority]++;
  result[muscle] = priority;
}

/**
 * Normalizes a MusclePriorities object: keeps only valid MuscleGroup keys and
 * `"focus"` / `"maintain"` values, enforces max 3 focus and max 6 maintain muscles,
 * and returns `undefined` when empty.
 */
export function normalizeMusclePriorities(raw: unknown): MusclePriorities | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;

  const result: MusclePriorities = {};
  const counts = { focus: 0, maintain: 0 };

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const muscle = resolveCanonicalMuscleGroup(key);
    const priority = parsePriorityValue(value);
    if (muscle && priority) addPriorityEntry(result, counts, muscle, priority);
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Parses flat Google Sheets columns (`focusMuscles`, `maintainMuscles`) into a
 * normalized `MusclePriorities` map. Focus takes precedence if a muscle appears in both.
 */
export function parseMusclePriorityColumns(
  focusRaw: unknown,
  maintainRaw: unknown,
): MusclePriorities | undefined {
  const result: MusclePriorities = {};
  const counts = { focus: 0, maintain: 0 };

  for (const muscle of parseMuscleList(focusRaw)) {
    addPriorityEntry(result, counts, muscle, "focus");
  }
  for (const muscle of parseMuscleList(maintainRaw)) {
    addPriorityEntry(result, counts, muscle, "maintain");
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

export function splitMusclePriorities(priorities?: MusclePriorities): {
  focus: MuscleGroup[];
  maintain: MuscleGroup[];
} {
  const focus: MuscleGroup[] = [];
  const maintain: MuscleGroup[] = [];
  if (!priorities) return { focus, maintain };

  for (const muscle of MUSCLE_GROUPS_ORDERED) {
    const value = priorities[muscle];
    if (value === "focus") focus.push(muscle);
    else if (value === "maintain") maintain.push(muscle);
  }
  return { focus, maintain };
}

/**
 * Toggles a muscle group into or out of `"focus"` or `"maintain"` while preserving
 * mutual exclusivity and bucket caps (max 3 focus, max 6 maintain).
 */
export function toggleMusclePriority(
  current: MusclePriorities | undefined,
  muscle: MuscleGroup,
  target: NonDefaultMusclePriority,
): MusclePriorities | undefined {
  const normalized = normalizeMusclePriorities(current) ?? {};
  const next: MusclePriorities = { ...normalized };

  if (next[muscle] === target) {
    delete next[muscle];
    return Object.keys(next).length > 0 ? next : undefined;
  }

  const { focus, maintain } = splitMusclePriorities(next);
  if (target === "focus" && focus.length >= MAX_FOCUS_MUSCLES) {
    return Object.keys(normalized).length > 0 ? normalized : undefined;
  }
  if (target === "maintain" && maintain.length >= MAX_MAINTAIN_MUSCLES) {
    return Object.keys(normalized).length > 0 ? normalized : undefined;
  }

  next[muscle] = target;
  return next;
}

export function isLegsMaintainPresetActive(priorities?: MusclePriorities): boolean {
  if (!priorities) return false;
  return LEGS_MAINTAIN_PRESET_MUSCLES.every((muscle) => priorities[muscle] === "maintain");
}

export function canActivateLegsMaintainPreset(priorities?: MusclePriorities): boolean {
  if (isLegsMaintainPresetActive(priorities)) return true;
  const { maintain } = splitMusclePriorities(priorities);
  const nonLegMaintainCount = maintain.filter(
    (muscle) => !LEGS_MAINTAIN_PRESET_MUSCLES.includes(muscle),
  ).length;
  return nonLegMaintainCount + LEGS_MAINTAIN_PRESET_MUSCLES.length <= MAX_MAINTAIN_MUSCLES;
}

/**
 * Toggles Quads, Hamstrings, and Glutes together in the `"maintain"` bucket.
 */
export function toggleLegsMaintainPreset(
  current: MusclePriorities | undefined,
): MusclePriorities | undefined {
  const normalized = normalizeMusclePriorities(current) ?? {};
  const next: MusclePriorities = { ...normalized };

  if (isLegsMaintainPresetActive(next)) {
    for (const muscle of LEGS_MAINTAIN_PRESET_MUSCLES) {
      delete next[muscle];
    }
    return Object.keys(next).length > 0 ? next : undefined;
  }

  if (!canActivateLegsMaintainPreset(next)) {
    return Object.keys(normalized).length > 0 ? normalized : undefined;
  }

  for (const muscle of LEGS_MAINTAIN_PRESET_MUSCLES) {
    next[muscle] = "maintain";
  }
  return next;
}
