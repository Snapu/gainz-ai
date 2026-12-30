export const WIZARD_STEPS = [
  { id: "goal", title: "Fitness Goal" },
  { id: "level", title: "Fitness Level" },
  { id: "days", title: "Workout Days" },
  { id: "duration", title: "Session Duration" },
  { id: "location", title: "Workout Location" },
  { id: "equipment", title: "Equipment" },
  { id: "stats", title: "Body Stats" },
  { id: "avatar", title: "Avatar" },
  { id: "extra", title: "Additional Info" },
] as const;

const PROFILE_EDIT_ONLY_STEPS = [{ id: "priorities", title: "Muscle Priorities" }] as const;

export const PROFILE_EDIT_MENU_STEPS = [
  WIZARD_STEPS[0],
  PROFILE_EDIT_ONLY_STEPS[0],
  ...WIZARD_STEPS.slice(1),
] as const;
