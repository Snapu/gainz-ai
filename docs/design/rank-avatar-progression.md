# Rank Avatar Progression Concept & Render Blueprint (Bold Option B)

Status: **V10 Progression Calibration (Untrained Rookie I Baseline + Monotone Intra-Bracket Escalation)**  
Target Assets: **48 WebP files** under `public/assets/ranks/{male|female}/` (`768×1024`, `3:4` portrait)  
Domain Mapping: `src/modules/sharedKernel/domain/userProgress.ts` (`getRankTierForLevel`, `AvatarPreference`, `resolveRankAvatarPath`, `isRookieAvatarTier`) · `src/modules/profile/domain/types.ts` (`UserProfile`) · [ADR-0006](../adr/0006-opt-in-rank-avatar-progression.md)

---

## 1. Overview & Brand Alignment

Gainz AI's long-term progression system spans **18 `RankTier` milestones** across **6 `RankBracket` epochs** (Level 1 to Level 300+). Rather than shifting hues arbitrarily across tiers—which obscures which rank is higher—or dressing athletes in gimmicky outfits, the entire progression stays **100 % native to Gainz AI's brand world**:

- **Unified Palette (Option A)**: Strictly **Obsidian + Platinum-White + Electric Lime** (`oklch(89% 0.2 135)`) across all 18 tiers, scaling monotonically from **0 % Electric Lime** (`Rookie`) to **90–100 % Platinum-White & Electric Lime climax** (`Apex`). Zero hue-hopping, zero gold, 100 % harmonious with `UserProgressCard.vue`'s Electric Lime XP bar, level badge, and `icon-512.png`.
- **Distinct Macro Light Geometry (130px Thumbnail Readable)**: Because color and gymwear stay unified, every bracket carries an unmistakable **macro light-shape signature** (crisp sidelight → thin Electric Lime contour → vertical LED light bars + chalk burst → steep triangular overhead shaft + Electric Lime sparks → diagonal multi-beam spotlights + kinetic brush strokes → Platinum eclipse / light walls / core flare) so `Pro`, `Elite`, and `World Class` never blur together at `130×155px`.
- **Constant Minimalist Gymwear (Bare Wrists Across All 18 Tiers)**: Loose matte slate-gray cotton crew-neck tee during `Rookie I–II` (shifting to fitted charcoal tee at `Rookie III`), then consistent, timeless **matte-black minimalist athletic sleeveless tank** from `Athlete I` through `G.O.A.T.` with **100 % bare forearms and bare wrists across every single tier** (zero wrist wraps, wristbands, watches, or gloves)—keeping full visual focus on forearm musculature, vascularity, pump, space scale, and light/atmosphere.
- **Anti-AI-Slop Signature (`Bold Option B`)**: Hand-illustrated **2D Graphic-Novel / Editorial Sports Illustration** (anchored to `q17-option-b.jpg`, `pilot-b-male-rank-1-lean.jpg`, `pilot-b-male-rank-1-full.jpg`, and `pilot-b-male-rank-12.jpg`) with visible angular brushwork and crisp noir ink contours.
- **Universal Self-Identification (Chest-Height Camera + 70° Overhead Brow Shadow)**: Deep graphic-novel brow shadow produced naturally by a **chest/sternum-height camera, steep 70° overhead key light, and subtle brow-forward chin-tuck**—preserving heroic stature without low-angle upward tilt exposing the eyes or producing hollow black ovals.
- **Opt-In Personalization & Smooth Post-Rookie Merge**: Athletes optionally choose presentation (`male` | `female`) and starting physique (`lean` | `standard` | `full`) via **image-only `Rookie I` cards** in the Setup Wizard (`stats` → `avatar`), decoupled from `fitnessGoal`, converging smoothly at `Athlete I` (Lv. 15).

---

## 2. Art Direction & Strict Negative Guardrails (Bold Option B)

### Art Direction

- **Style**: **Bold 2D Graphic-Novel / Editorial Sports Illustration** — visible angular painterly brushwork, crisp high-contrast noir ink contours, graphic shadow shapes, and expressive painted rimlight strokes.
- **Authoritative Style Benchmark**: `q17-option-b.jpg` (`Male Athlete II`).
- **Signature Gaze & Brow Shadow Anchor (Visible Focused Eyes + Uniform 3/4-Front Gaze)**: Use a **chest/sternum-height camera** combined with a **steep 70° overhead key light** and natural graphic brow modeling so eyes remain **clearly visible, focused, and determined** across all 48 renders (no pitch-black hollow eye sockets, no sleepy downward/closed eyes), paired with a **uniform 3/4-front torso angle looking forward-right / toward the viewer** and **one locked facial likeness per gender from Rank 1 to 18** (no facial reset at Rank 10).
- **Decoupled Head-Only Reference Rule (Anti-Clone Prompting)**: Never pass previous full-body rank renders as composition/pose templates across stages. Crop a tight **head-and-hair-only anchor (`anchor-{male|female}-head-only.jpg`, zero shoulders/torso/tank)** per gender so facial likeness & Bold Option B brushwork stay locked across Ranks 1–18 while shoulder width, trap thickness, arm girth, vascularity, pose, and lighting scale freely across every tier.

### Strict Negative Guardrails (All 48 Renders)

- ❌ **Zero smooth airbrushed AI-slop**: Never smooth out graphic brushwork, ink contours, or tactile illustration texture into generic airbrushed digital painting.
- ❌ **Zero photorealism**: No photographic skin pores, DSLR lens bokeh, or studio photography look.
- ❌ **Zero hollow black eye ovals or downward-closed eyes**: Eyes must always remain visible, sharp, and focused under crisp upper-brow shading.
- ❌ **Zero anime or fantasy tropes or trigger words**: No anime/manga faces, no swords/weapons, no dragons/mythical creatures, no magic runes/summoning circles, no medieval armor or capes. In prompts, also avoid fantasy-biased phrases like *"pulsing aura"* or *"halo"*—describe grounded *"eclipse rimlight, backlit stadium mist, expressive angular paint strokes"*. *(Single intentional exception: Rank 18 `G.O.A.T.` — and ONLY Rank 18 — intentionally uses an upward-surging Dragon Ball Z-inspired Platinum-White + Electric Lime graphic power-up aura as the final pinnacle payoff.)*
- ❌ **Zero sci-fi suits or gimmicky outfits**: No mech suits, visors, wrestling singlets, championship belts, or glowing circuit-board seam patterns.
- ❌ **Zero off-brand rainbow hues**: No cyan, orange/amber, violet/magenta, or gold—stick strictly to Obsidian, Slate/Steel-Gray, Platinum-White, and Electric Lime.
- ❌ **Zero text or UI overlays**: No text, numbers, Roman numerals (`I`, `II`, `III`), logos, badges, or decorative borders anywhere in the artwork.
- ❌ **Zero caricature or body-shaming**: All starting builds—especially `full`—are illustrated with **dignity, quiet determination, and grounded athletic seriousness**.

---

## 3. 48-Asset Personalization & Smooth Post-Rookie Merge Architecture

### Asset Path Convention (`public/assets/ranks/`)

- **Branched Rookie Tiers (`rank-1` – `rank-3`, `2 × 3 × 3 = 18` files)**:
  - `public/assets/ranks/{male|female}/rank-{1|2|3}-{lean|standard|full}.webp`
- **Unified Post-Rookie Track (`rank-4` – `rank-18`, `2 × 15 = 30` files)**:
  - `public/assets/ranks/{male|female}/rank-{4..18}.webp`
- **Total Asset Footprint**: **48 WebP files** (`768×1024`, ~60–100 KB each ≈ **~3.4 MB total**, vs. ~13.5 MB for the 18 legacy PNGs).

### Two Character Identity Anchors (Locked Per Presentation)

- **Male Archetype (`male`)**: Male athlete silhouette, short dark textured hair with clean low-to-mid side fade, angular jaw, brow shadow via chin-tuck + 70° overhead key light — strictly consistent across all ranks.
- **Female Archetype (`female`)**: Female athlete silhouette, dark hair tied back in a practical athletic ponytail, defined brow/jaw planes, brow shadow via chin-tuck + 70° overhead key light (grounded strength athlete, never glamour model) — strictly consistent across all ranks.

### Smooth `Rookie I → II → III → Athlete I` Convergence Arc

All 6 `Rookie I` cards (`male` + `female` × `lean` / `standard` / `full`) use an **identical dark concrete home-gym corner, calm neutral Day-1 expression (relaxed brow, NO aggressive hero scowl), natural relaxed shoulders, truly loose cotton tee with wide sleeves (zero chest/arm outlines), empty steel barbell (zero weight plates), and Platinum-White lighting template**, with **bare wrists across all `Rookie I–III` stages** and unmistakable `lean` vs `standard` vs `full` silhouette contrast for both `male` and `female`. Behind the athlete, the squat rack barbell progresses visibly: **`Rookie I` empty steel bar → `Rookie II` 1 big plate/side → `Rookie III` 2 big plates/side**.

1. **`lean` (*Slim / Schmal*)**: Genuinely skinny/lanky untrained Day-1 beginner (~35–37 % frame width: narrow sloping shoulders, thin neck, smooth unmuscled arms, baggy sleeves with visible air gap, zero pump/veins) at `Rookie I` → early forearm/shoulder tone & 1 plate/side at `II` → solid lean athletic frame in fitted charcoal tee, towel & 2 plates/side at `III` → merges into `Athlete I`.
2. **`standard` (*Standard*)**: Everyday average untrained Day-1 beginner (~43–44 % frame width: natural slightly rounded shoulders, soft untoned arms without separation, softer everyday cheeks/jaw, zero fitness-model shading, zero pump/veins) at `Rookie I` → emerging upper-body tone & 1 plate/side at `II` → athletic novice build in fitted charcoal tee, towel & 2 plates/side at `III` → merges into `Athlete I`.
3. **`full` (*Full / Füllig*)**: Visibly overweight/heavier higher-body-fat untrained Day-1 beginner (~54–56 % frame width: rounder fuller cheeks, softer jaw/neck, fuller belly & soft unmuscled arms) in a loose slate cotton tee with quiet dignity at `Rookie I` → noticeably softer transition at `II` (still fuller cheeks/waist, no sudden chiseled biceps, 1 plate/side) → sturdy/solid strength-athlete frame (strong shoulders/traps, realistic fuller waist, 2 plates/side) in fitted charcoal tee at `III` → merges cleanly into `Athlete I`.
4. **Smooth `Athlete I` (`rank-4`) Landing**: Keep `Athlete I` **solidly athletic with healthy natural body fat** (broad shoulders, toned arms) rather than suddenly shredded with an extreme V-taper—reserving sharp V-taper & delt cuts for **`Athlete II–III` (`rank-5`–`rank-6`)** so the merge feels natural across all three starting builds.

### Female Physiology Calibration (`Pro` – `Apex`)

Keep full natural female athletic shoulder, upper-back, trap, and arm fullness plus crisp muscle separation on par with elite natural strength athletes, while dialing **chest striations and anterior-delt vein density ~1–2 brackets softer than `male`** (e.g., `Pro` = athletic definition + subtle forearm veins; `Elite`/`World Class` = dense athletic shoulders/arms/back + clean forearm/bicep vascularity under tension, avoiding stage-dehydrated chest striations).

---

## 4. Framing, Asset Format & Full-Width Hero `UserProgressCard.vue`

Designed for [`UserProgressCard.vue`](../../src/shared/presentation/components/UserProgressCard.vue):

- **Full-Width Portrait Hero Layout (No Tap Detail Sheet)**: Renders full-bleed inside `<UiCard class="w-full shrink-0 overflow-hidden p-0">` (`min-h-[19rem] sm:min-h-[20rem]`) using `object-cover object-top`, `decoding="async"`, and an `@error` guard so desktop/mobile crops never slice the athlete's head.
- **Floating Lower-Torso Overlay**: Because `Athlete I`–`G.O.A.T.` share a calm matte-black tank across the lower torso, a seamless bottom gradient (`bg-linear-to-t from-card via-card/80 via-[42%] to-transparent`) lets the rank title + `UiBadge` level pill, thin `h-1` Electric Lime XP bar + next-rank caption, and 4 full-width KPI columns (`Tonnage`, `Aktiv`, `Trainings`, `Gesamt-XP`) float cleanly over the belly/lower-torso area without clipping text or overflowing a 38px circle badge.
- **Aspect Ratio & Resolution**: **3:4 vertical portrait (`768×1024` px)**, **WebP**.
- **Camera Crop & Locked Distance**: **Upper-body / 3/4 waist-up portrait** at an **identical locked camera distance across all 48 renders** (top of dark athletic shorts visible at the bottom edge, constant head scale comfortably in the upper third with generous headroom) so there are zero close-up zoom illusions and body mass scales purely through real silhouette width, keeping key torso/shoulder/aura action in the upper 60 % and leaving the bottom 30 % lower torso calm/dark.

---

## 5. DDD Architecture, Setup Wizard & PWA Spec (Phase B Code Integration)

- **Single Source of Truth in `sharedKernel/domain`**:
  - Define `AvatarGenderSchema`, `AvatarStartBuildSchema`, `AvatarPreferenceSchema`, `DEFAULT_AVATAR_PREFERENCE`, and `resolveRankAvatarPath(rankTierOrLevel, preference?)` in `src/modules/sharedKernel/domain/` (re-exported via `sharedKernel/domain` and `sharedKernel/presentation`).
  - `profile/domain/types.ts` imports those schemas downward from `@/modules/sharedKernel/domain` using a **tolerant normalizing enum helper** (`.trim().toLowerCase()` + `.catch(undefined)` so manual Google Sheet edits never brick `loadUserProfileInfra`).
  - `userProgressStore.ts` (`platform/presentation/stores/`) reads `profileStore.userProfile` via `@/modules/profile/presentation` and resolves `UserProgress` via `@/modules/sharedKernel/presentation`, complying 100 % with `architecture.boundaries.test.ts`.
- **Lazy Persistence & Non-Blocking Setup Wizard (`WizardFlow.vue`)**:
  - `WIZARD_STEPS` adds `"avatar"` directly after `"stats"`.
  - Top segmented toggle (`UiToggleGroup` guarded against `undefined` deselection): **Male / Female** (*Männlich / Weiblich*), plus three clickable **image-only `Rookie I` cards** (`lean`, `standard`, `full`) with zero visible body-type adjectives underneath (`aria-label` only: `Slim` / `Standard` / `Full` · `Schmal` / `Standard` / `Füllig`).
  - Keep `userProfile.avatarGender` / `avatarStartBuild` `undefined` until explicit interaction (avoiding spurious 1500ms Google Sheets auto-saves); keep `Continue` always enabled with defaults so users never hit global `skipWizard()` and accidentally skip `extra` (`Additional Info`).
  - **Context-Aware Quick-Edit (`level >= 15`)**: When editing via `GlobalHeaderActions.vue` once `level >= 15` (`Athlete I+`), display a 1-line helper note clarifying that the starting physique applies only to `Rookie I–III` while keeping `Male / Female` cleanly toggleable.
- **PWA Offline Runtime Cache (`public/service-worker.ts`)**:
  - Keep `vite.config.ts` `injectManifest.globPatterns` lean (do not precache all 48 WebPs on install), and add a capped runtime `CacheFirst` / `StaleWhileRevalidate` route in `public/service-worker.ts` for `url.pathname.startsWith("/assets/ranks/")`.

---

## 6. Five Monotonically Scaled Progression Pillars

All 5 axes scale **strictly upward** from `Rookie I` to `G.O.A.T.` with **distinct macro light geometry** at every bracket:

| `RankBracket` | Levels | 1. Macro Light Geometry & Lime Intensity | 2. Physique: Mass, Pump & Vascularity (`male` / `female` calibrated) | 3. Atmosphere: Chalk, Sparks & Kinetic Strokes | 4. Space Scale & Architecture | 5. Constant Gymwear (Option 1) |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **1. Rookie** *(branched)* | 1–10 | **0 % Lime**: Dim cool **Platinum-White** (`I`, empty bar) → clearer Platinum-White (`II`, 1 plate/side) → crisp Platinum-White rimlight (`III`, 2 plates/side) | Untrained Day-1 `lean`/`std`/`full` start (relaxed brow & shoulders) → gradual novice tone (`II`, softer `full` transition) → sturdy athletic novice (`III`). **Zero pump, zero veins.** | **0 % effects** — clean air, zero lime/chalk/sparks | Cramped dim concrete home corner; barbell loads: **0 → 1 → 2 plates/side** | Loose matte slate-gray cotton tee (`I`) → cleaner slate tee (`II`) → fitted matte charcoal tee + towel (`III`), **bare wrists** |
| **2. Athlete** | 15–25 | **~20 % Lime**: One-sided subtle Lime rim (`I`) → dual crisp Lime rim + gym depth (`II`) → full sharp dual Lime contour rim (`III`) | Solid natural athletic merge (`I`) → lean athletic tone & active tension (`II`) → broader defined shoulders/arms & emerging V-taper (`III`). **No heavy vein networks.** | **Clean air** (`I`–`II`) → faint **trace chalk** on bare hands (`III`) | Modern dark-concrete performance gym, matte steel racks | **Matte-black minimalist sleeveless athletic top** (bare forearms/wrists) |
| **3. Pro** | 30–50 | **~40 % Lime**: Heavy dark obsidian lab pillars with **2 dim Lime slits** (`I`) → **4 bright slits** (`II`) → **6 blazing slits** + dual rimlight (`III`) | Clearly **larger, denser muscle volume** (fuller capped delts, traps, arms), solid **pump**, distinct **forearm & bicep veins** (female: toned + subtle forearm veins) | Clean air (`I`) → light airborne dust + chalked bare hands (`II`) → iconic **Chalk-Clap explosion** (`III`) | Heavy dark matte-obsidian performance-lab pillars | **Matte-black minimalist sleeveless athletic top**, **bare forearms/wrists**, chalk-dusted bare hands (`II`–`III`) |
| **4. Elite** | 60–100 | **~60 % Lime**: Narrow dim overhead Lime shaft (`I`) → brighter central shaft (`II`) → wide blazing overhead Lime spotlight (`III`) | Strong strength density (thicker traps, firmer delts, fuller forearms, clear veins, moderate → high pump & sweat sheen) — deliberately **compact below World Class & Apex** | Faint embers (`I`) → medium glowing Lime sparks (`II`) → dense sharp **Electric Lime sparks** (`III`) | Raw, nearly pitch-black industrial concrete & steel training hall | Same **matte-black minimalist sleeveless athletic top**, **bare wrists** |
| **5. World Class** | 125–187 | **~80 % Lime**: **2 subtle arena beams** (`I`) → **4 diagonal beams** (`II`) → **6 blazing stadium beams** (`III`) *(NO boxing ring ropes)* | Peak competition-grade density, **sharp muscular separation** & striations (`male`), dominant shoulder-to-waist ratio, high vascularity | Clean stadium (`I`) → first angular white/Lime strokes (`II`) → maximal **kinetic brushstrokes** + peak Most-Muscular / Hands-Clasp (`III`) | Colossal dark steel-trussed competition stadium *(NO boxing ring ropes)* | Same **matte-black minimalist sleeveless athletic top**, **bare wrists** |
| **6. Apex (Solo)** | 200 / 250 / 300 | **90–100 % Architectural Scale & DBZ Brand-Aura Climax (ZERO circles, ZERO medieval arches)**:<br>• `Icon (90 %)`: Sleek **modern obsidian monolith pillars** flooded by cascading Platinum-White & Electric Lime light sheets, swirling mist, bright motes<br>• `Living Legend (95 %)`: Towering **vertical obsidian-monolith light canyon** + bright vertical Platinum-White/Lime light walls + embers<br>• `G.O.A.T. (100 %)`: **Warm natural athletic skin tones**, normal dark hair (slightly wind-lifted tips), bare chalked fists + **upward-surging Dragon Ball Z-inspired Bold Option B graphic-novel power-up aura strictly in Platinum-White + Electric Lime with crisp crackling electric micro-arcs**, keeping lower belly tank dark | **Sculptural realistic peak athleticism**: maximal density, commanding silhouette width — **`G.O.A.T. (18)` matches or slightly exceeds `Living Legend (17)` in shoulder/arm mass** (never narrower) | Swirling cascading mist & motes (`Icon`) → monolith embers (`Living Legend`) → upward-roaring graphic DBZ aura flames & electric micro-arcs (`G.O.A.T.`) | Modern obsidian monolith hall (`Icon`) → vertical light canyon (`Living Legend`) → dark arena storm horizon (`G.O.A.T.`) | Same **matte-black minimalist sleeveless athletic top**, **bare forearms/wrists** |

### Six-Stage Physique Ladder & Frame-Width Budget (Brackets 1–6)

Every bracket enforces an explicit visual silhouette cap in the 3:4 portrait frame at a **fixed camera distance** so musculature progresses continuously through `Rank 18` instead of maxing out early at `Elite`:

| `RankBracket` | Ranks | Athletic Archetype | Shoulder Width in 3:4 Frame | Traps, Neck, Vascularity & Separation |
| :--- | :---: | :--- | :---: | :--- |
| **1. Rookie** *(branched)* | 1–3 | Untrained `lean` / `std` / `full` → fit novice in tee | Loose tee fits comfortably; generous room left & right | Zero pump sheen, zero veins |
| **2. Athlete** | 4–6 | Wiry/lean calisthenics & recreational athlete | **~48–53 %** of frame width | **Flat slim traps** (no bulky traps), slender toned arms, **0 % veins**, **0 % pump sheen** |
| **3. Pro** | 7–9 | Dedicated 2–3 yr gym regular *(strictly capped below Elite)* | **~56–61 %** of frame width | Sporty shoulders, moderate neck/traps (no thick heavyweight traps), **1–2 subtle forearm veins** (`II`–`III`), light sweat sheen |
| **4. Elite** | 10–12 | Compact heavy strength athlete *(distinct step up from Pro, compact below World Class)* | **~64–68 %** of frame width | Stronger rising traps & shoulders, denser forearms with clear forearm veins & moderate pump (NOT yet giant cannonball delts or bicep vein webs) |
| **5. World Class** | 13–15 | Classic Physique / Elite CrossFit Games competitor | **~72–76 %** of frame width | Dominant V-taper (wide striated delts tapering to tight waist), razor-sharp delt/bicep/tricep cuts, high vascularity |
| **6. Apex (Solo)** | 16–18 | Monumental lifetime heavyweight peak | **~80–84 %+** of frame width | Towering thick high traps, massive cannonball delts visibly dwarfing `Elite` & `World Class`, maximal realistic cuts & vascularity *(female athletically calibrated)* |

### Intra-Bracket `I → II → III` Monotone Escalation Formula (`Entry → Tension → Bracket Peak`, ~30% → ~65% → 100%)

Strictly **ZERO boxing-guard poses** anywhere across all 18 tiers, and **Stage III must ALWAYS be the most dominant pose, widest/hardest physique, and strongest lighting/effects of the bracket** (never stepping back to relaxed arms-down after an active Stage II pose):

1. **Stage I — Entry (~30 % bracket light)**: Calm upright stance with arms relaxed at sides, chest-height camera, visible focused eyes (relaxed neutral Day-1 brow for `Rookie I`), muted entry lighting, clean air.
2. **Stage II — Tension (~65 % bracket light)**: Controlled strength-training tension (clenched bare fists at sides, braced shoulders, chalked hands ready, or single-arm forearm tension), noticeably brighter bracket light & rimlight, emerging atmosphere, visibly broader/more defined than Stage I.
3. **Stage III — Bracket Peak (100 % bracket light)**: The bracket's **most iconic, dominant pose** (e.g., `Rookie III` braced fists + towel, `Pro III` Chalk-Clap explosion, `World Class III` Most-Muscular / Hands-Clasp peak, `Elite III` max braced power stance), widest/hardest physique in the bracket, **100 % peak lighting & contrast**, and maximal bracket atmosphere so `I < II < III` reads unmistakably at a glance.

---

## 7. Complete 18-Tier Blueprint Matrix

All `id`, `level`, and localized `EN / DE` titles match [`leveling.ts`](../../src/modules/sharedKernel/application/leveling.ts), [`en.ts`](../../src/shared/presentation/i18n/locales/en.ts), and [`de.ts`](../../src/shared/presentation/i18n/locales/de.ts) verbatim.

| Tier | `RankTierId` | Min Lv. | EN / DE Title | `RankBracket` | Physique (Mass, Pump, Vascularity) | Pose & Camera (`Chest-Height Max`) | Gymwear | Macro Light Geometry & Effects |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| `rank-1` | `foundation` | 1 | **Rookie I** / *Einsteiger I* | Rookie (I) | **Branched untrained Day-1**: `lean` (~35–37 % narrow sloping shoulders, thin smooth arms) · `standard` (~43–44 % everyday soft build) · `full` (~54–56 % fuller cheeks/belly/soft arms, dignified). Zero pump/veins | Relaxed natural arms-down stance, **calm neutral Day-1 brow** (no scowl), chest-level | Loose matte slate-gray cotton tee, wide sleeves (**bare wrists**) | Dim cramped concrete home corner, **empty steel barbell (0 plates)**, muted Platinum-White light, 0 % Lime/effects |
| `rank-2` | `consistent` | 5 | **Rookie II** / *Einsteiger II* | Rookie (II) | **Branched**: early novice tone (`lean`/`std`) or softer trimmer transition (`full`, still fuller cheeks/waist — no sudden chiseled biceps). Zero pump/veins | Upright active tension, clenched bare fists slightly braced at sides (**no boxing guard, bare wrists**) | Cleaner matte slate-gray cotton tee (**bare wrists**) | Home squat rack with **1 big plate/side**, clearer cool Platinum-White light, 0 % Lime/effects |
| `rank-3` | `committed` | 10 | **Rookie III** / *Einsteiger III* | Rookie (III) | **Branched**: `lean`/`std` fit novice; `full` sturdy athletic transition (strong shoulders, realistic waist) | Proud braced hero stance, squared shoulders, clenched bare fists + towel over shoulder (**bare wrists**) | Fitted matte charcoal athletic tee (**bare wrists**) | Concrete home gym, **2 big plates/side**, crisp Platinum-White rimlight, 0 % Lime |
| `rank-4` | `disciplined` | 15 | **Athlete I** / *Athlet I* | Athlete (I) | **Unified**: Solid natural athletic build (healthy body fat, broader shoulders, smooth merge) | Upright calm stance, arms relaxed at sides, focused gaze | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Dark-concrete performance gym, **one-sided subtle Electric Lime rim** (~20 %), clean air |
| `rank-5` | `structured` | 20 | **Athlete II** / *Athlet II* | Athlete (II) | **Unified**: Lean athletic tone, emerging V-taper & shoulder definition (broader/more tense than `I`) | Controlled strength tension, braced shoulders, clenched bare fists at sides (**no boxing guard**) | Matte-black minimalist sleeveless top (**bare wrists**) | Performance gym rig, **dual crisp Electric Lime contour rim** + gym depth, clean air |
| `rank-6` | `resilient` | 25 | **Athlete III** / *Athlet III* | Athlete (III) | **Unified**: Peak Athlete symmetry, stronger shoulders/arms & light pump (clearly distinct from `I`) | Active braced power stance, squared shoulders, clenched bare fists | Matte-black minimalist sleeveless top (**bare wrists**) | Deeper performance gym, **full sharp dual Electric Lime rim** + **trace chalk** on bare hands |
| `rank-7` | `dedicated` | 30 | **Pro I** / *Profi I* | Pro (I) | **Unified**: Clearly **larger muscle volume** (fuller delts, chest, traps, arms), solid pump, subtle forearm veins | Calm upright stance, arms relaxed at sides, focused eyes | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Heavy dark obsidian lab pillars with **2 dim recessed Electric Lime slits** (~35 %), clean air |
| `rank-8` | `methodical` | 40 | **Pro II** / *Profi II* | Pro (II) | **Unified**: Dense sculpted upper body, thicker forearms, clear forearm veins | Controlled strength tension, chalked bare hands ready/braced at sides or waist | Matte-black minimalist sleeveless top (**bare wrists**), chalked hands | Obsidian lab pillars with **4 bright recessed Lime slits** (~70 %) + **light airborne chalk dust** |
| `rank-9` | `seasoned` | 50 | **Pro III** / *Profi III* | Pro (III) | **Unified**: Peak Pro thickness, deep deltoid-arm separation, full pump & bicep/forearm veins | **Iconic Chalk-Clap explosion** in front of chest (peak Pro pose) | Matte-black minimalist sleeveless top (**bare wrists**), chalked hands | Blazing obsidian lab pillars with **6 vivid recessed Lime slits** (100 %) + dual rimlight + **white chalk burst** |
| `rank-10` | `proficient` | 60 | **Elite I** / *Elite I* | Elite (I) | **Unified**: Compact heavy strength build (~64 % width, stronger traps than Pro, forearm veins) | Calm upright entry stance, arms relaxed at sides, stoic gaze | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Near-black raw concrete/steel hall + **narrow dim overhead Lime shaft** (~35 %) + faint embers |
| `rank-11` | `advanced` | 75 | **Elite II** / *Elite II* | Elite (II) | **Unified**: Stronger compact thickness (~66 % width, moderate pump, forearm/upper-arm veins) | Controlled power stance bracing one bare flexed arm taut | Matte-black minimalist sleeveless top (**bare wrists**) | Near-black raw industrial hall + **brighter central overhead Lime shaft** (~70 %) + **medium glowing Lime sparks** |
| `rank-12` | `veteran` | 100 | **Elite III** / *Elite III* | Elite (III) | **Unified**: Peak Elite conditioning (~68 % width, thicker traps/delts, clear veins, heavy pump & sweat sheen) | **Maximum braced strength power stance** (dominant Elite peak pose, fists clenched, traps flexed) | Matte-black minimalist sleeveless top (**bare wrists**) | Near-black raw industrial hall + **wide blazing overhead Lime spotlight** (100 %) + **dense sharp Lime sparks** |
| `rank-13` | `specialist` | 125 | **World Class I** / *Weltklasse I* | World Class (I) | **Unified**: Competition-grade muscular density, sharp separation, dominant shoulder-waist ratio | Calm upright entry stance, arms relaxed at sides | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Colossal dark steel-trussed stadium (**NO boxing ring ropes**), **2 subtle arena Lime beams**, clean air |
| `rank-14` | `performance` | 150 | **World Class II** / *Weltklasse II* | World Class (II) | **Unified**: Sculpted competition musculature, sharp definition & vascularity | Dynamic angled tension stance, bare forearms tensed | Matte-black minimalist sleeveless top (**bare wrists**) | Colossal stadium (**NO boxing ring ropes**), **4 diagonal beams** + first **white/Lime brushstrokes** |
| `rank-15` | `highCapacity` | 187 | **World Class III** / *Weltklasse III* | World Class (III) | **Unified**: Maximal realistic competition physique, deepest separation & widest World Class silhouette | **Iconic Most-Muscular / Hands-Clasp Peak pose** | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Colossal stadium (**NO boxing ring ropes**), **6 blazing stadium beams** (100 %) + maximal **white/Lime kinetic brushstrokes** |
| `rank-16` | `master` | 200 | **Icon** / *Ikone* | Apex (Solo) | **Unified**: Timeless sculptural peak athleticism, dense & balanced, crisp vascularity | Centered proud chest-height stance, clenched bare fists at sides | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Sleek **modern obsidian monolith pillars** (**NO medieval church stone arches, NO circles**) flooded by **cascading Platinum-White & Lime light sheets**, mist & motes |
| `rank-17` | `elite` | 250 | **Living Legend** / *Lebende Legende* | Apex (Solo) | **Unified**: Peak lifetime muscular maturity, carved separation & commanding width | Hero 3/4 power stance, flexed bare forearm, fierce visible gaze | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Towering **vertical obsidian-monolith light canyon** + bright vertical Platinum-White/Lime walls + mist & embers |
| `rank-18` | `pinnacle` | 300 | **G.O.A.T.** / *G.O.A.T.* | Apex (Solo) | **Unified**: Ultimate peak perfection—warm athletic skin, **shoulder/arm mass matching or exceeding `Living Legend (17)`** | Open frontal chest-height power-up stance, bare chalked fists | Matte-black minimalist sleeveless athletic top (**bare wrists**) | Dark arena storm + **upward-surging Dragon Ball Z-inspired Platinum-White & Electric Lime graphic aura flames + crackling electric micro-arcs** |

---

## 8. Two-Gate Render QA & Phase B Integration Plan

### Step A: Targeted Verification Run (4 Test Images, 2×2 Batches)
Validate the unified **Obsidian + Platinum-White + Electric Lime** ladder, distinct macro light geometry, chest-height + 70° overhead brow shadow, and bottom-left safe zone across:
- `female/rank-1-standard` (`0 % Lime`, Platinum sidelight)
- `male/rank-8` (`Pro II` — `40 % Lime`, vertical LED slits + chalk burst)
- `male/rank-12` (`Elite III` — `60 % Lime`, steep overhead shaft + sharp Lime sparks)
- `female/rank-18` (`G.O.A.T.` — `100 %` Platinum-White flare + sweeping Lime brushwork)

### Step B: Full 48-Asset Rollout (2-Gate QA) & Code Integration
1. **Gate 1 (`Rookie I` Parity)**: Render all 6 `Rookie I` cards with identical lighting/framing/backdrop and verify zero contrast bias.
2. **Gate 2 (`130px` Bracket Contact Sheet)**: Render Stage I unified anchors (`rank-4, 7, 10, 13, 16, 17, 18`) per gender and verify macro light-geometry separation at `130×155px` before rendering Stages II & III.
3. Export all 48 assets to `768×1024` WebP (`public/assets/ranks/{male|female}/*.webp`) and delete legacy `public/assets/ranks/rank-*.png`.
4. Implement `sharedKernel/domain` schemas + `resolveRankAvatarPath`, tolerant `profile/domain` parsing, `WizardFlow` visual-only step, `UserProgressCard.vue` (`object-top`, corner scrim, `@error`), `public/service-worker.ts` runtime cache, DE/EN i18n, and unit/architecture tests.
