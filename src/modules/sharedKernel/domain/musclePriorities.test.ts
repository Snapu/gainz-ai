import { describe, expect, it } from "vitest";
import {
  canActivateLegsMaintainPreset,
  isLegsMaintainPresetActive,
  MAX_FOCUS_MUSCLES,
  MAX_MAINTAIN_MUSCLES,
  normalizeMusclePriorities,
  parseMusclePriorityColumns,
  splitMusclePriorities,
  toggleLegsMaintainPreset,
  toggleMusclePriority,
} from "./musclePriorities";

describe("musclePriorities domain primitives", () => {
  it("normalizes valid entries, ignores invalid keys/values, and enforces caps", () => {
    const normalized = normalizeMusclePriorities({
      chest: "FOCUS",
      Lats: "focus",
      "Side Delts": "focus",
      Biceps: "focus", // exceeds max 3 focus
      Quads: "maintain",
      Hamstrings: "maintain",
      Glutes: "maintain",
      Abs: "maintain",
      Calves: "maintain",
      Triceps: "maintain",
      "Front Delts": "maintain", // exceeds max 6 maintain
      "Invalid Muscle": "focus",
      "Upper Back": "normal",
    });

    expect(normalized).toEqual({
      Chest: "focus",
      Lats: "focus",
      "Side Delts": "focus",
      Quads: "maintain",
      Hamstrings: "maintain",
      Glutes: "maintain",
      Abs: "maintain",
      Calves: "maintain",
      Triceps: "maintain",
    });
    expect(splitMusclePriorities(normalized).focus).toHaveLength(MAX_FOCUS_MUSCLES);
    expect(splitMusclePriorities(normalized).maintain).toHaveLength(MAX_MAINTAIN_MUSCLES);
    expect(normalizeMusclePriorities({})).toBeUndefined();
    expect(normalizeMusclePriorities(null)).toBeUndefined();
  });

  it("parses flat CSV sheet columns with focus precedence on conflict", () => {
    const parsed = parseMusclePriorityColumns(
      "Chest, lats, Unknown, Side Delts, Calves",
      "Quads, chest, Hamstrings, Glutes",
    );

    expect(parsed).toEqual({
      Chest: "focus",
      Lats: "focus",
      "Side Delts": "focus",
      Quads: "maintain",
      Hamstrings: "maintain",
      Glutes: "maintain",
    });
    expect(parseMusclePriorityColumns("", "")).toBeUndefined();
  });

  it("toggles muscles with mutual exclusivity and bucket caps", () => {
    let state = toggleMusclePriority(undefined, "Chest", "focus");
    expect(state).toEqual({ Chest: "focus" });

    // Switching the same muscle to maintain overrides focus
    state = toggleMusclePriority(state, "Chest", "maintain");
    expect(state).toEqual({ Chest: "maintain" });

    // Clicking maintain again returns muscle to normal (undefined when empty)
    state = toggleMusclePriority(state, "Chest", "maintain");
    expect(state).toBeUndefined();

    // Enforces max 3 focus
    state = toggleMusclePriority(
      { Chest: "focus", Lats: "focus", "Side Delts": "focus" },
      "Biceps",
      "focus",
    );
    expect(state).toEqual({ Chest: "focus", Lats: "focus", "Side Delts": "focus" });

    // Enforces max 6 maintain
    state = toggleMusclePriority(
      {
        Quads: "maintain",
        Hamstrings: "maintain",
        Glutes: "maintain",
        Abs: "maintain",
        Calves: "maintain",
        Biceps: "maintain",
      },
      "Triceps",
      "maintain",
    );
    expect(state).not.toHaveProperty("Triceps");
  });

  it("toggles the 1-tap Legs maintain preset safely while respecting the maintain cap", () => {
    const activated = toggleLegsMaintainPreset({ Chest: "focus", Quads: "focus" });
    expect(activated).toEqual({
      Chest: "focus",
      Quads: "maintain",
      Hamstrings: "maintain",
      Glutes: "maintain",
    });
    expect(isLegsMaintainPresetActive(activated)).toBe(true);

    const deactivated = toggleLegsMaintainPreset(activated);
    expect(deactivated).toEqual({ Chest: "focus" });
    expect(isLegsMaintainPresetActive(deactivated)).toBe(false);

    // Blocked if 4 other non-leg muscles are already maintain (4 + 3 = 7 > 6)
    const crowded = {
      Abs: "maintain" as const,
      Calves: "maintain" as const,
      Biceps: "maintain" as const,
      Triceps: "maintain" as const,
    };
    expect(canActivateLegsMaintainPreset(crowded)).toBe(false);
    expect(toggleLegsMaintainPreset(crowded)).toEqual(crowded);
  });
});
