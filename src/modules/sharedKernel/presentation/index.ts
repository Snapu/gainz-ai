export {
  applyAiCleanupResults,
  calculateUserProgress,
  clearLearnedMap,
  getLearnedMuscleMap,
} from "@/modules/sharedKernel/application";
export type {
  AvatarGender,
  AvatarPreference,
  AvatarStartBuild,
  FatigueTriggerId,
  RankTierId,
  UserProgress,
} from "@/modules/sharedKernel/domain";
export {
  AvatarGenderSchema,
  AvatarPreferenceSchema,
  AvatarStartBuildSchema,
  DEFAULT_AVATAR_PREFERENCE,
  exerciseNameKey,
  formatDurationMinutes,
  formatDurationSeconds,
  isoDateString,
  isRookieAvatarTier,
  resolveRankAvatarPath,
} from "@/modules/sharedKernel/domain";
