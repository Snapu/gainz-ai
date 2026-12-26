import { z } from "zod";

export const AvatarGenderSchema = z.enum(["male", "female"]);
export type AvatarGender = z.infer<typeof AvatarGenderSchema>;

export const AvatarStartBuildSchema = z.enum(["lean", "standard", "full"]);
export type AvatarStartBuild = z.infer<typeof AvatarStartBuildSchema>;

export const AvatarPreferenceSchema = z.object({
  gender: AvatarGenderSchema.optional(),
  startBuild: AvatarStartBuildSchema.optional(),
});
export type AvatarPreference = z.infer<typeof AvatarPreferenceSchema>;

export const DEFAULT_AVATAR_PREFERENCE: Readonly<{
  gender: AvatarGender;
  startBuild: AvatarStartBuild;
}> = {
  gender: "male",
  startBuild: "standard",
};

export type RankTierId =
  | "foundation"
  | "consistent"
  | "committed"
  | "disciplined"
  | "structured"
  | "resilient"
  | "dedicated"
  | "methodical"
  | "seasoned"
  | "proficient"
  | "advanced"
  | "veteran"
  | "specialist"
  | "performance"
  | "highCapacity"
  | "master"
  | "elite"
  | "pinnacle";

export interface RankTierDefinition {
  readonly rankNumber: number;
  readonly id: RankTierId;
  readonly level: number;
  readonly title: string;
  readonly description: string;
}

const ROOKIE_BRANCH_MAX_RANK = 3;

/**
 * Grounded athletic rank tiers that scale with long-term training consistency.
 */
const RANK_TIERS: readonly RankTierDefinition[] = [
  {
    rankNumber: 1,
    id: "foundation",
    level: 1,
    title: "Rookie I",
    description: "Every strength journey starts with the very first logged set.",
  },
  {
    rankNumber: 2,
    id: "consistent",
    level: 5,
    title: "Rookie II",
    description: "First momentum built through steady weekly sessions.",
  },
  {
    rankNumber: 3,
    id: "committed",
    level: 10,
    title: "Rookie III",
    description: "Training has become an established weekly routine.",
  },
  {
    rankNumber: 4,
    id: "disciplined",
    level: 15,
    title: "Athlete I",
    description: "Showing up and executing the plan, even on demanding days.",
  },
  {
    rankNumber: 5,
    id: "structured",
    level: 20,
    title: "Athlete II",
    description: "Volume, recovery, and progression clicking into place.",
  },
  {
    rankNumber: 6,
    id: "resilient",
    level: 25,
    title: "Athlete III",
    description: "Adapting through fatigue cycles without losing momentum.",
  },
  {
    rankNumber: 7,
    id: "dedicated",
    level: 30,
    title: "Pro I",
    description: "Months of deliberate effort showing across core lifts.",
  },
  {
    rankNumber: 8,
    id: "methodical",
    level: 40,
    title: "Pro II",
    description: "Measured overload and sharp execution block after block.",
  },
  {
    rankNumber: 9,
    id: "seasoned",
    level: 50,
    title: "Pro III",
    description: "A full year of structured strength work behind your baseline.",
  },
  {
    rankNumber: 10,
    id: "proficient",
    level: 60,
    title: "Elite I",
    description: "High work capacity paired with technical precision under load.",
  },
  {
    rankNumber: 11,
    id: "advanced",
    level: 75,
    title: "Elite II",
    description: "Sustained progression across years of training cycles.",
  },
  {
    rankNumber: 12,
    id: "veteran",
    level: 100,
    title: "Elite III",
    description: "Triple-digit benchmark forged by patience and smart pacing.",
  },
  {
    rankNumber: 13,
    id: "specialist",
    level: 125,
    title: "World Class I",
    description: "Years of deliberate work reflected in exceptional resilience.",
  },
  {
    rankNumber: 14,
    id: "performance",
    level: 150,
    title: "World Class II",
    description: "High-level strength sustained across competitive seasons.",
  },
  {
    rankNumber: 15,
    id: "highCapacity",
    level: 187,
    title: "World Class III",
    description: "Rare training maturity built through years of relentless output.",
  },
  {
    rankNumber: 16,
    id: "master",
    level: 200,
    title: "Icon",
    description: "A benchmark of long-term dedication others look up to.",
  },
  {
    rankNumber: 17,
    id: "elite",
    level: 250,
    title: "Living Legend",
    description: "Ironclad consistency over more than a decade under the bar.",
  },
  {
    rankNumber: 18,
    id: "pinnacle",
    level: 300,
    title: "G.O.A.T.",
    description: "The pinnacle: lifetime mastery of strength, longevity, and grit.",
  },
];

/**
 * Resolve the highest unlocked rank tier definition for an athlete level.
 */
export function getRankTierForLevel(level: number): RankTierDefinition {
  const safeLevel = Number.isFinite(level) ? level : 1;
  let current: RankTierDefinition = RANK_TIERS[0];

  for (const tier of RANK_TIERS) {
    if (safeLevel >= tier.level) {
      current = tier;
    } else {
      break;
    }
  }

  return current;
}

/**
 * Resolve the next rank tier and remaining levels needed to unlock it.
 */
export function getNextRankInfo(level: number): {
  nextRankId?: RankTierId;
  levelsToNextRank?: number;
} {
  const safeLevel = Number.isFinite(level) ? Math.max(1, level) : 1;
  const next = RANK_TIERS.find((tier) => tier.level > safeLevel);
  if (!next) return {};
  return {
    nextRankId: next.id,
    levelsToNextRank: next.level - safeLevel,
  };
}

function resolveRankTier(rankTierOrLevel: RankTierId | number): RankTierDefinition {
  if (typeof rankTierOrLevel === "string") {
    return RANK_TIERS.find((tier) => tier.id === rankTierOrLevel) ?? RANK_TIERS[0];
  }
  return getRankTierForLevel(rankTierOrLevel);
}

/**
 * Whether the given rank tier or athlete level still uses branched Rookie I–III avatars.
 */
export function isRookieAvatarTier(rankTierOrLevel: RankTierId | number): boolean {
  return resolveRankTier(rankTierOrLevel).rankNumber <= ROOKIE_BRANCH_MAX_RANK;
}

/**
 * Resolve the public WebP asset path for a RankTierId or athlete level and avatar preference.
 * Rookie tiers (1-3) branch by starting build; Athlete I+ (4-18) share one track per gender.
 */
export function resolveRankAvatarPath(
  rankTierOrLevel: RankTierId | number,
  preference?: AvatarPreference,
  baseUrl = "",
): string {
  const base = baseUrl.replace(/\/$/, "");
  const tier = resolveRankTier(rankTierOrLevel);
  const gender = preference?.gender ?? DEFAULT_AVATAR_PREFERENCE.gender;
  const startBuild = preference?.startBuild ?? DEFAULT_AVATAR_PREFERENCE.startBuild;

  if (tier.rankNumber <= ROOKIE_BRANCH_MAX_RANK) {
    return `${base}/assets/ranks/${gender}/rank-${tier.rankNumber}-${startBuild}.webp`;
  }

  return `${base}/assets/ranks/${gender}/rank-${tier.rankNumber}.webp`;
}

export interface UserProgress {
  level: number;
  totalXP: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  progressPercent: number;
  readiness: number;
  rankId: RankTierId;
  title: string;
  description: string;
  avatar: string;
  nextRankId?: RankTierId;
  levelsToNextRank?: number;
  totalWorkoutDays: number;
  totalVolumeKg: number;
  totalSets: number;
  totalReps: number;
  journeyDurationWeeks: number;
  firstSessionDate: Date;
  xpBreakdown: {
    discipline: number;
    intensity: number;
    progression: number;
    mastery: number;
  };
}
