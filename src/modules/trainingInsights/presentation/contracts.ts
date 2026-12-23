export type {
  DeloadExcludeRange,
  DeloadOverlayExerciseShape,
  DeloadRecommendationKind,
  MuscleActivation,
  MuscleGroup,
  MuscleGroupInsight,
  ProjectDeloadWorkoutOptions,
  VolumeLandmark,
} from "@/modules/trainingInsights/domain";
export {
  getMuscleActivation,
  isBilateralDumbbellExercise,
  MAX_FATIGUE_RISK_SCORE,
  normalizeExerciseName,
  RECOVERY_HOURS,
  resolveDeloadRecommendationKind,
  resolveManualPhasePrefill,
  VOLUME_LANDMARKS,
} from "@/modules/trainingInsights/domain";
