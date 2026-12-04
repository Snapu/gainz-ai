export type {
  DeloadOverlayExerciseShape,
  DeloadRecommendationKind,
  MuscleActivation,
  MuscleGroup,
  MuscleGroupInsight,
  ProjectDeloadWorkoutOptions,
  VolumeLandmark,
} from "@/modules/trainingInsights/domain";
export {
  computeDeloadTargetSets,
  getMuscleActivation,
  isBilateralDumbbellExercise,
  MAX_FATIGUE_RISK_SCORE,
  normalizeExerciseName,
  projectDeloadExercise,
  projectDeloadWorkout,
  RECOVERY_HOURS,
  resolveDeloadRecommendationKind,
  VOLUME_LANDMARKS,
} from "@/modules/trainingInsights/domain";
