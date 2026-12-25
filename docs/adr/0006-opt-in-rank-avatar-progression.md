# Opt-In Rank Avatar Progression & Post-Rookie Track Merge

Status: accepted  
Date: 2026-12-09

We decouple `RankAvatar` selection from `fitnessGoal` through an explicit, opt-in `AvatarPreference` (`avatarGender`: `male` | `female`, `avatarStartBuild`: `lean` | `standard` | `full`) chosen visually without visible body-type text labels during the Setup Wizard (immediately after `stats`, optional/skippable, editable anytime in Profile, and defaulting to `male` + `standard` for existing users). Starting builds branch only across the `Rookie` `RankBracket` (`rank-1` through `rank-3`), then converge into one unified athletic track per presentation from `Athlete I` (`rank-4`) through `G.O.A.T.` (`rank-18`), yielding 48 assets total.

## Considered Options

- **Auto-assigning body builds from `fitnessGoal` (`lose_fat` / `build_muscle`)**: Rejected due to high body-shaming risk, mismatch with multi-select or changing training goals, and long `Rookie` dwell times (~2–3 months at ~1.3 levels/week).
- **Full 3-build branching across all 18 `RankTier`s (108 assets)**: Rejected as unnecessary asset bloat and maintenance overhead once an athlete reaches `Athlete I`.
- **Single unbranched 18-asset male-only set**: Rejected because it limits cross-gender self-identification and misses the voluntary starting-contrast motivation hook.

## Consequences

- Backwards-compatible across existing athletes via optional `UserProfile` fields, tolerant normalizing Zod enum parsing (`undefined` until explicit interaction, preventing spurious Google Sheets auto-saves), and Google Sheets `ensureSheetHeaders`.
- `AvatarPreference` schemas, `DEFAULT_AVATAR_PREFERENCE`, and `resolveRankAvatarPath` live in `sharedKernel/domain` (imported downward by `profile/domain` and `platform/presentation`), avoiding circular `sharedKernel` ↔ `profile` dependencies and preserving `architecture.boundaries.test.ts` isolation.
- In Quick-Edit mode once an athlete reaches `Athlete I` (Lv. 15+), the wizard displays a concise context note explaining that `avatarStartBuild` applies only during `Rookie I–III` while keeping `male` / `female` toggleable.
- Visual-only Setup Wizard image cards avoid judgmental body-type adjectives while preserving accessible localized labels (`Slim` / `Standard` / `Full` · `Schmal` / `Standard` / `Füllig`) for screen readers and Profile summaries.
- Total WebP bundle stays compact (~3.4 MB for 48 assets vs. ~13.5 MB for the 18 legacy PNGs).
