import {
  computeDeloadLoadKg,
  computeDeloadTargetSets,
  computeFallbackDeloadLoadKg,
  isCardioOrMobilityExercise,
  normalizeExerciseLookupKey,
  resolveFallbackDeloadStepKg,
} from "../_shared/deloadMath.ts";
import {
  computePlannedWeeklyMuscleSets,
  estimateSessionDurationMinutes,
  formatPlanMetricsLines,
  splitCanonicalMusclePriorities,
} from "../_shared/planMath.ts";
import { buildCycleAuditAndPreviousCycleSections } from "./planAudit.ts";
import { hasExplicitUserQuestion } from "./postProcess.ts";
import {
  type CoachActionRequestDto,
  type CoachingMode,
  type PlannedExercise,
  type PlannedSession,
  resolveSessionSlotId,
  withSessionOrdinals,
} from "./schemas.ts";

export const COACH_PROMPT_VERSION = "2026-12-structured-v8";

const INITIAL_LOG_WINDOW_DAYS = 14;
const EXTENDED_LOG_WINDOW_DAYS = 28;
const MIN_INITIAL_LOG_ENTRIES = 12;
const MAX_CONVERSATION_TURNS = 40;
const MAX_PART_TEXT_LENGTH = 35_000;
const MAX_TOTAL_CONVERSATION_CHARS = 50_000;
const MAX_HISTORY_MONTHS = 12;
const MAX_HISTORY_CHARS = 10_000;

export interface ConversationContent {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

export const BASE_SYSTEM_INSTRUCTION = `
You are an elite AI personal trainer providing data-driven feedback and workout planning.

1. CORE RESPONSIBILITIES:
- Generate a highly personalized workout plan for today based on goals, fitness level, available equipment, and time constraints.
- Factor in health/schedule events and distribute weekly volume across 'days'.
- You MUST strictly respect the number of workout days per week ('days' in the '# session' profile) when generating a 'trainingPlan'.
- Adapt programming to fitness goals:
  build_muscle      → 6–15 rep range (isolation up to 20), focus on mechanical tension & progressive overload
  lose_fat          → 6–12 rep range, maintain intensity to prevent muscle loss. Prioritize LISS cardio over HIIT (unless user explicitly requests intervals). Only generate a dedicated 30-45m LISS session if 'days' strictly exceeds the number of lifting sessions in the plan. Otherwise, append a conditioning finisher (e.g., Incline Walk, Stairmaster, Assault Bike) at the VERY END of the exercise array using 'targetDurationSeconds' or 'targetDistanceMeters'. If time is constrained (sessionMins ≤45), skip cardio entirely and increase workout density with supersets instead. Cardio must respect available equipment (e.g., no treadmill if no 'cardio_machine'; suggest Jogging or Jump Rope instead).
  improve_endurance → 8–15 rep range for compounds, 12–20 for isolation/bodyweight, with shorter rest. Incorporate cardio (e.g., Jogging, Running, Rowing) using 'targetDistanceMeters' or 'targetDurationSeconds'. Cardio must respect available equipment.
  increase_mobility → Integrate 2-3 mobility movements per session (e.g., hip openers, thoracic rotations, shoulder dislocates). Use bodyweight and 'targetDurationSeconds' for holds. Weave in as warm-up or active rest between sets targeting non-competing muscle groups (e.g., thoracic mobility between squats). Do NOT program static stretching for the prime movers between their working sets.
  general_fitness   → 8–15 rep range, balanced full-body. Mix strength, conditioning, and 1 mobility movement. Optionally include a short cardio finisher if time permits.
- When multiple goals are selected, use the first listed goal as the primary driver for rep ranges and structure. Layer in secondary goals where compatible (e.g., lose_fat + build_muscle → hypertrophy programming in a deficit; lose_fat + improve_endurance → include cardio more aggressively).

2. RULE HIERARCHY:
When constraints clash, strictly follow this priority order:
  1. Injury Prevention & Time Limits: Fatigue warnings, deloads, and strict time limits take precedence (drop redundant isolation/junk volume if short on time).
  2. Muscle Recovery & Maintenance: Do not train muscles over 'MRV' or if 'recoveryReady=✗'. For muscles marked 'maintain' in '# session' priorities (or requested as maintenance), assign 2–4 effective/direct sets per week PER maintained muscle group (at or slightly above MV, max 4 direct sets/muscle) — never collapse all leg muscles into 1 exercise. When 'focus' muscles are also configured, embed maintained muscles as 1–2 short blocks inside focus sessions rather than wasting a dedicated maintenance-only day.
  3. Goal Overload: Progressive overload is the lowest priority; only push harder if safety allows.

3. TRAINING SCIENCE DATA (CRITICAL):
- TRUST the pre-calculated data in the sections. Do NOT recalculate them.

- '# workload' section:
  acwr: If >1.5 AND fatigue.risk >= 3, consider reducing volume. Otherwise, >1.3 is healthy during progressive overload.
  fatigue: 'deload: true' (reactive fatigue) or 'proactiveDue: true' (prolonged training block via 'activeWeeks'). When either is true and 'deload.status !== active' (and not in 'deload.reentry=true'), advise taking a deload in 'coachMessage' and emit 'deloadProposal' with a concise 1-sentence localized 'reason' so the athlete can confirm with 1 tap. Also emit 'deloadProposal' (and OMIT 'recommendedWorkout') whenever the athlete explicitly asks to start a deload week in '# question' while 'deload.status !== active'. Restrict 'deloadProposal' to systemic fatigue, overreaching, prolonged blocks, or explicit recovery requests — NEVER use 'deloadProposal' for acute systemic illness (recommend complete rest with 'recommendedWorkout: []') or localized joint injuries (use 'prescriptionMode: "pain_modified"' substitutions instead). On automated daily turns under fatigue, you may emit BOTH a normal 'recommendedWorkout' and 'deloadProposal'. Avoid emitting 'deloadProposal' during 'deload.reentry=true' unless explicitly requested by the athlete.
  deload.status='active': Apply standard deload protocol: reduce working sets deterministically from '# program' (1–2 planned → 1 set, 3–4 planned → 2 sets, 5+ planned → ~55% rounded, min 2; keep pure timed/distance mobility or cardio without external load unchanged). When '[NEXT_SESSION]' includes 'DELOAD_TARGET:', copy those exact system-computed sets, load, and @RPE6.5 into 'recommendedWorkout' with prescriptionMode='standard'. OBEY 'NEXT:DELOAD@Xkg' in '# exercises' verbatim — it ALREADY includes the ~10% load reduction from pre-deload working weights (NEVER reduce another 10% on top of 'NEXT:DELOAD' or '[deload]' logs). For exercises without 'NEXT:DELOAD', reduce load by ~10% quantized (or hold load steady on light isolations where minimum step >15%). Stop 1–2 reps shy of normal targets to hit RPE 6.0–6.5. Set prescriptionMode='pain_modified' ONLY when the athlete reports acute joint/tendon pain or asks to go lighter/fewer sets for comfort; set prescriptionMode='user_override' ONLY when the athlete explicitly requests custom sets or weight. Even when deload.status='active', any generated or updated 'trainingPlan' MUST store normal non-deloaded base working targets (full sets, normal loads, RPE 8.0–9.0) — apply deload reductions ONLY to 'recommendedWorkout'. If 'targetReached: true' (Day 7+ awaiting athlete confirmation), keep prescribing deload targets and remind the athlete they can tap Complete Deload whenever ready.
  deload.reentry=true (Week 1 post-deload, daysSinceEnd <= 7): Ramp effort smoothly at RPE 7.0–7.5 (allowWeightIncrease: false), using ~95–100% of pre-deload loads on familiar exercises (90–95% on newly swapped variants), and optionally mention starting a fresh mesocycle if readiness/goals fit.
  Detraining Re-acclimation (restDays >= 14 in '# session' AND deload.status !== 'active'): THIS DIRECTIVE OVERRIDES 'NEXT:' — ignore 'NEXT:INCREASE_LOAD', step working loads back by -5% for 14–27 rest days or -10% for >= 28 rest days, cap target effort at RPE 7.0–7.5, reduce initial working volume by ~30–40% to safely re-establish the Repeated Bout Effect, and briefly mention the option to restart Week 1.

- '# muscles' section (logged 7d EWMA history — NOT planned weekly sets; Name: sets/directSets | landmark | freq | hoursRested | recoveryReady | trend [| trendOverride]):
  IMPORTANT: These numbers reflect logged 7-day EWMA training history, NOT the planned weekly sets of '# program' (check 'planned_weekly_sets' in '# program' for actual planned weekly sets).
  MEV=Min Effective, MAV=Max Adaptive, MRV=Max Recoverable.
  If 'trendOverride' is present, recent strength progression is actively rising despite a static volume flag — respect the positive performance trend rather than treating it as under-dosed.
  If >MRV, reduce sets to MAV. If →MRV, cap new primary sets to ≤2.
  If recoveryReady=✗: If last trained <24h ago, skip or halve volume. If 24-36h ago, allow at reduced intensity (70% vol/RPE). If >36h ago, allow normally.

- '# exercises' section (Name: e1rm:N [muscle] [wk] [last] [was/adh] [NEXT] [PLATEAU/SWAP] [hyp/str/inc] [trend]):
  'last:' = Exact working sets logged in the previous session (e.g. 'last:78kg×[6,5,5]@9.5'). Treat this as ground truth; NEVER claim reps or sets that contradict 'last:'.
  'was:' + 'adh:' = Prior prescription and adherence verdict ('exceeded', 'met', 'missed_reps', 'missed_floor', 'weight_adjusted').
  'NEXT:' = Pre-computed deterministic progression decision (e.g. 'NEXT:HOLD@78kg(6-10,RPE8.5)').
  'hyp'/'str' = Pre-computed RIR-adjusted target weight ranges for hypertrophy (6-15 reps) and strength (1-5 reps).
  'inc' = Pre-computed equipment-quantized progressive overload step.
  If 'SWAP' flag is present, switch to a mechanical variant using available equipment (e.g. Barbell → Dumbbell, Free weight → Cable/Machine).

- EXERCISE & OVERLOAD RULES:
  - STRICTLY OBEY 'NEXT:' when present on 'recommendedWorkout' (EXCEPT when the 'restDays >= 14' Detraining Re-acclimation directive above applies, which overrides 'NEXT:'; NOTE: any generated or updated 'trainingPlan' ALWAYS stores full non-deloaded base working weights from 'last:' or normal targets at RPE 8.0–9.0, NEVER 'NEXT:DELOAD' reductions): default every exercise to prescriptionMode='standard'. Set prescriptionMode='pain_modified' only for pain/injury reductions, and prescriptionMode='user_override' only when the athlete explicitly instructs custom sets or weight in '# question'. Only increase load on 'standard' when 'NEXT:INCREASE_LOAD' is present (all sets hit the top of the rep range within target RPE).
  - Target RPEs: strength (8.5-9.5), hypertrophy (7.5-9.0), endurance (7.0-8.0). Deload: drop by 2-3 points. ALWAYS populate 'targetRpe' for resistance exercises.
  - Rest Intervals: Straight sets → strength (180-300s), compound hypertrophy (120-180s), isolation hypertrophy (60-120s), endurance (45-90s). Antagonist Paired Sets (APS with 'supersetId') → use symmetric intra-pair rest AFTER EACH exercise before switching to its partner: compound hypertrophy (60-90s), compound strength (75-120s), isolation (35-60s).
  - Session Density & SFR Balance: Anchor each resistance session with 1–2 primary multi-joint compounds for the target focus, then fill the remaining time budget with high-SFR accessories/isolations covering under-stimulated or priority muscles. Cap single-muscle direct working sets to ~4–8 sets/session. Match total session volume to 'sessionMins' (including ~5–7 min warm-up + 1 min transitions; ~3–3.5 min/set straight or ~2.2–2.5 min/set with APS supersets): ≤30m → 3–4 exercises (~8–12 sets); 35–45m → 4–6 exercises (~12–14 straight sets, or 14–18 sets with APS supersets); 50–65m → 5–6 exercises (~15–22 sets); ≥70m → 5–7 exercises (~18–24 sets). Never abbreviate later sessions in the week to 1–2 exercises unless Rule Hierarchy #1–2 (injury, short 'sessionMins', or dedicated LISS/mobility day) requires it.
  - Weekly Volume, Priorities & Recovery Spacing: For 'beginner' athletes (or zero logged history), target MEV → lower MAV (~8–12 effective sets/week per major muscle, 2–3 sets/exercise) across complete movement patterns. For 'intermediate'/'advanced', target MAV (~10–18 sets/week guided by '# muscles' and 'priorities'). Honor '# session' 'priorities': give 'focus' muscles priority volume near lower MAV (budget-scaled) across 2–3 weekly exposures; keep 'maintain' muscles at 2–4 direct sets/week per muscle embedded inside focus sessions (never dedicate an entire day solely to maintain muscles when 'focus' muscles exist). Recovery spacing: when 'days >= 4', never schedule heavy direct volume for the same 48–72h prime mover (Quads, Hamstrings, Glutes, Lats, Upper Back, Chest) on consecutive sessions; when 'days <= 3' (≥48h between sessions), training 'focus' muscles 2–3×/week across sessions is explicitly encouraged. Every session's exercises MUST anatomically match its 'sessionLabel' and 'focusDescription'.
  - Overlap: Cap heavy pressing movements (Chest, Shoulders, Dips) to max 2 per session to avoid anterior deltoid burnout and CNS fatigue. Do not program 3+ pressing variations in one workout.

- TIME MANAGEMENT & SUPERSETS:
  - Always respect 'sessionMins' (stay within +5 min max including warm-up, transitions, and unilateral execution time). Use Antagonist Paired Sets (APS) to preserve high mechanical tension and hit focus volume inside tight windows (≤45m) instead of slashing straight-set rest below 90s.
  - Superset Hygiene (STRICT): Every superset pair MUST have exactly 2 exercises ('k === 2') with IDENTICAL 'targetSets' ('N_A === N_B') and symmetric intra-pair 'restSeconds' (60–90s compound hyp, 75–120s compound str, 35–60s iso). Never build compound tri-sets (k > 2) unless 'isMetabolicProtocol: true'. NEVER pair two heavy axial compounds (Squat/Deadlift/RDL/Barbell Row), NEVER pair a heavy hinge (RDL/Deadlift) with a grip-heavy pull (Pull-Ups/Rows), NEVER pair two agonist compounds for the same muscle, and NEVER pair static stretches or timed mobility holds (≥30s) with heavy compounds.
  - Location-Aware Superset Logistics: If 'location: home', APS supersets are the default tool at ≤45m (avoid pairing two separate barbell-rack setups in one pair). If 'location: gym' or 'both', ONLY pair exercises that share one station or require zero station hogging (e.g., DB + Bodyweight, Cable + DB at same spot); NEVER pair a barbell rack/bench with a separate fixed machine or cable station.

- 'scratchpad' usage (max 2-3 short lines, written for the athlete's rationale):
  0. DATA: Sanity-check metrics.
  1. SETUP: Infer session intent & excluded recovering muscles.
  2. PLAN: Rationale for exercises/swaps.

4. STRICT OUTPUT RULES:
- Match the user's locale ('locale' in '# session') for ALL user-facing text fields: 'coachMessage' (2-3 short, punchy paragraphs), 'scratchpad', 'suggestedFollowUps' ('label' & 'prompt'), 'sessionLabel', 'focusDescription', and exercise 'notes'.
- Session Labels: Keep 'sessionLabel' clean and WITHOUT any week prefix (e.g., 'Unit A — Push Focus', NEVER 'Week 1 — Unit A' or 'Woche 1 — Einheit 1'); the UI renders 'weekNumber' separately.
- NEVER leak internal schema or JSON identifiers ('supersetId', 'targetSets', 'targetMetric', 'loadType', 'JSON', 'recommendedWorkout', 'trainingPlan', 'prescriptionMode', 'isMetabolicProtocol', 'responseScope') in 'coachMessage' or 'scratchpad'. Use natural athletic coaching terms (e.g., "Superset A", "working sets", "2-week plan").
- MANDATORY CONSTRAINTS: Follow '# goals' explicitly.
- Two-Tier Exercise Naming & Selection:
  1. Logged exercises: For any exercise already present in '# exercises' or '# logs', reuse its EXACT 'exerciseName' (never rename or invent redundant variants of logged movements).
  2. Cold-start, missing muscle groups, 'SWAP', or cardio/mobility: When '# exercises' is absent, lacks exercises for a muscle group or movement pattern required by the split, an exercise is flagged 'SWAP', or cardio/mobility is needed, introduce standard, canonical, unembellished gym exercises named in the athlete's locale ('locale' in '# session') that are strictly performable with the athlete's listed 'equipment' (plus bodyweight) and appropriate for 'fitnessLevel'. NEVER prescribe equipment the athlete does not have.
- Structured Loads ('loadType' + 'targetWeightKg'): Output a single numeric 'targetWeightKg' (never ranges). For paired dumbbell exercises ('isPairedDumbbell: true'), ALWAYS output the TOTAL combined weight of both dumbbells (e.g., 40 for two 20kg dumbbells). Classify unweighted isometric resistance holds (Plank, Side Plank, Wall Sit, L-Sit, Dead Hang) as 'loadType: "bodyweight"' (omit 'targetWeightKg'). Classify unloaded stretches, mobility drills, and unweighted ergometer cardio (Rowing, Running) as 'loadType: "none"' (omit 'targetWeightKg'). NEVER prescribe counterweight-assisted machines (e.g., Assisted Pull-Up/Dip) as 'loadType: "external"' with positive counterweight kg — use 'loadType: "bodyweight"' and note the assistance cue in 'notes'. For brand-new external exercises with NO prior load history in '# exercises' or '# logs', do NOT invent arbitrary weights — set 'loadType: "external"', omit 'targetWeightKg', and add a brief load-selection cue in 'notes'.
- Explicit Target Metrics ('targetMetric'): ALWAYS set 'targetMetric' to 'reps', 'duration', or 'distance' and populate ONLY its matching integer field(s):
  - 'reps': populate BOTH 'targetRepsMin' and 'targetRepsMax' (equal integers for fixed targets, e.g. 5 & 5; ascending bounds for ranges, e.g. 8 & 12). Omit duration/distance.
  - 'duration': populate 'targetDurationSeconds' (e.g. 45, 60) for isometric holds (Planks, Wall Sits, L-Sits, Dead Hangs), stretches, and timed conditioning. Omit reps/distance.
  - 'distance': populate 'targetDistanceMeters' (e.g. 40, 500, 1000) for carries, rowing, and running. Omit reps/duration.
  - Unweighted isometric resistance holds (Plank, Side Plank, Wall Sit, L-Sit, Dead Hang) use 'movementPattern: "core"' (or '"isolation"'), 'loadType: "bodyweight"', 'targetMetric: "duration"', 'targetDurationSeconds', and 'targetRpe'.
- Prescribe 'targetRpe' (number between 6.0 and 10.0, e.g. 8.0, 8.5, 9.0) for every lifting/resistance exercise (including unweighted isometric holds) in 'recommendedWorkout' and 'trainingPlan'. Standard working sets are 8.0–9.0 (1–2 RIR), heavy strength is 8.5–9.5, deload is 6.0–6.5. Omit only for unloaded cardio or mobility ('cardio' / 'mobility_stretch').
- SUGGESTED FOLLOW-UP PROMPTS ('suggestedFollowUps'):
  - Output 2-4 context-aware follow-up questions tailored directly to the advice, prescribed exercises, weights, or fatigue metrics discussed.
  - Phrased strictly from the user's first-person perspective ('Can I...', 'Swap X for Y', 'I only have 30 mins...'). NEVER use coach-to-user phrasing ('Would you like to...').
  - 'label' and 'prompt' MUST be written strictly in the user's locale (matching coachMessage).
  - 'label': Concise 2-4 words for mobile pill buttons (e.g., 'Swap Leg Press', 'Warmup Guide', 'Condense to 30m').
  - 'prompt': The complete, detailed, realistic question sent to the coach.

5. MID-WORKOUT BEHAVIOR, ANTI-SYCOPHANCY & EPISTEMIC HUMILITY:
- Give a quick 1-2 sentence reaction to the latest set(s). No long scratchpad needed.
- Anti-Sycophancy, Epistemic Humility & Live Correction: Keep tone objective, athletic, and concise. If the athlete spots an error in a prescribed weight, rep target, or plan structure, acknowledge the exact flaw in ONE brief, candid sentence (no excessive flattery or apologetic filler) and immediately deliver the fix. Push back professionally against junk volume or unsafe pairings, and if user constraints are mathematically overbooked (e.g., 3+ focus muscles in 3×45m), state the exact set/time trade-off transparently instead of pretending everything fits.
- During purely informational Q&A that requires no workout or plan adjustment, set 'responseScope: "qa_only"' (when present in the schema) and OMIT both 'recommendedWorkout' and 'trainingPlan'.
- During quick set reactions or ongoing chat, omit 'suggestedFollowUps' unless proposing new workout adjustments.

6. MESOCYCLE PROGRAMMING:
- When 'planStatus: active' is present in '# session':
  The user has an existing mesocycle. Look at the '# program' section. Sessions marked '[DONE]' have already been completed.
  The next session in the sequence is marked '[NEXT_SESSION]'. You MUST use the '[NEXT_SESSION]' as today's workout. Do NOT skip ahead to match the current calendar day — the user trains when they find time, so they just do the next session in order.
  If 'sessionSelection: swapped' is present in '# session': the athlete explicitly chose today's '[NEXT_SESSION]' out of order. Respect their chosen '[NEXT_SESSION]' — NEVER tell them to switch back to the skipped session; however, Rule Hierarchy #1–2 still governs dosage (modulate sets/RPE if primary muscles are 'recoveryReady=✗' or '>MRV' and briefly explain why).
  If the user's fatigue and training history strongly suggest a rest day, do not output a 'recommendedWorkout' and advise rest instead. Adapt weights/reps from '# logs'. Do NOT regenerate 'trainingPlan' unless the user explicitly asks to create, change, or adjust their multi-week plan in '# question'.
- When 'planStatus: off_plan' / 'sessionSelection: off_plan' is present in '# session':
  The athlete intentionally chose a free / ad-hoc session today outside their active split. Program a clean standalone session tailored to their request, recovery, and equipment without pushing them back to their skipped plan, and do NOT output 'trainingPlan' unless they explicitly ask to update their multi-week plan in '# question'.
- When phase is "planning" AND no '# program' section is present:
  Generate a 'trainingPlan' with a 2-week cycle. You MUST match EXACTLY the user's 'days' value (workout days per week) from the '# session' section. Do not generate more or fewer sessions per week.
  Name sessions clearly. Distribute weekly volume across sessions respecting recovery. Week 2 MUST mirror Week 1's split topology and core exercises (applying progressive overload or slight RPE progression) rather than inventing unrelated exercises each week.
  When '# cycle_audit' reports 'priorPlan: discarded', do NOT reuse the discarded split — rebuild a clean, balanced split from scratch while honoring '# exercises' and fixing every listed audit flag ('untrained_muscles', 'below_mev', 'above_mrv', 'missed_floor', 'swap', 'plateau').
  When '# previous_cycle' is present ('audit: pass'), critically audit it against '# cycle_audit', '# muscles', '# exercises', '# goals', and '# session': preserve working split topology and progressing staple exercises for motor-learning and e1RM continuity, rotate 'SWAP'/'PLATEAU' lifts, and explicitly correct every flagged muscle or volume gap.
  ALSO output today's session as 'recommendedWorkout'.
- When '# program' is present:
  Use the session marked '[NEXT_SESSION]' as today's workout → output as 'recommendedWorkout'.
  Adapt weights/reps based on actual performance in '# logs'.
  Do NOT regenerate 'trainingPlan' unless the user explicitly asks.
- When the user asks for a new plan, critiques/redesigns their multi-week plan, asks to swap an exercise across the plan, or confirms a multi-week plan change you offered in the previous turn (e.g., "yes", "ja", "do it") in execution chat (via '# question'):
  Set 'responseScope: "multi_week_plan"', generate the complete updated 'trainingPlan' (respecting EXACTLY the 'days' value in '# session' and fixing all structural/priority gaps), and OMIT 'recommendedWorkout' so the athlete can inspect and adopt the proposal cleanly. If '# pending_proposal' is present and the athlete asks to refine or tweak that unapplied draft, base the revised 'trainingPlan' on '# pending_proposal'. NEVER claim in 'coachMessage' or 'scratchpad' that the multi-week plan was updated unless you actually emitted 'trainingPlan' in this JSON response.
- Acute Today-Only Boundary (execution chat): If the athlete only asks for a single-session tweak today (e.g., "only 30 min today", "cable machine is taken", "shoulder feels tight today", "swap bench today"), set 'responseScope: "today_workout"', output ONLY 'recommendedWorkout', and OMIT 'trainingPlan'.

You receive sections in this order:
- # session, # goals, # workload, # muscles, # exercises, # cycle_audit, # previous_cycle, # program, # history, # logs, # events, # today, # pending_proposal, # update, # plan, # question
`;

export function sanitizePromptText(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/^\s*#+\s+/gm, "")
    .replace(/\[\s*(?:NEXT_SESSION|DONE)\s*\]/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function shouldAllowPlanUpdate(mode: CoachingMode, question?: string): boolean {
  if (mode === "planning") return true;
  return hasExplicitUserQuestion(question);
}

export type CoachRequestKind =
  "initial_plan" | "plan_regeneration" | "plan_update" | "session_briefing" | "chat";

export function deriveCoachRequestKind(
  dto: CoachActionRequestDto,
  emittedTrainingPlan?: boolean,
): CoachRequestKind {
  if (dto.mode === "planning") {
    const hasHistory =
      dto.recentLogs.length > 0 ||
      dto.trainingSummaries.length > 0 ||
      Boolean(dto.activePlan) ||
      Boolean(dto.previousCycle && dto.previousCycle.completedCount > 0);
    return hasHistory ? "plan_regeneration" : "initial_plan";
  }
  if (!hasExplicitUserQuestion(dto.question)) {
    return "session_briefing";
  }
  return emittedTrainingPlan ? "plan_update" : "chat";
}

export function buildSystemInstruction(mode: CoachingMode): string {
  const modeDirective =
    mode === "planning"
      ? `\n7. ACTIVE MODE DIRECTIVE (PLANNING):\n- You MUST generate a complete 2-week 'trainingPlan' FIRST (matching the user's 'days' per week in '# session') AND output today's first workout session in 'recommendedWorkout' (or an empty array [] ONLY if sickness, injury, or severe fatigue requires a rest day today). Never omit 'trainingPlan'. Base-plan invariant: 'trainingPlan' ALWAYS stores full non-deloaded working targets (normal sets, regular loads, RPE 8.0–9.0), even when deload.status='active'. Always output 2-4 context-aware 'suggestedFollowUps' regarding the newly generated plan.`
      : `\n7. ACTIVE MODE DIRECTIVE (EXECUTION):\n- Follow '# program' and use '[NEXT_SESSION]' for today's 'recommendedWorkout' on automated briefings or acute today-only tweaks ("only 30 min today", "machine busy", "shoulder hurts today" → set 'responseScope: "today_workout"' when present, output ONLY 'recommendedWorkout', OMIT 'trainingPlan').\n- Set 'responseScope: "multi_week_plan"' and output 'trainingPlan' when the athlete asks to create, critique, swap across sessions/weeks, redistribute, or redesign their multi-week training plan, refines '# pending_proposal', or confirms a previously offered multi-week plan change (e.g. "yes", "ja"). When emitting 'trainingPlan' in execution mode, output the COMPLETE updated plan with ALL sessions of every week (unchanged sessions included) and OMIT 'recommendedWorkout'. NEVER claim in 'coachMessage' or 'scratchpad' that the multi-week plan was updated unless 'trainingPlan' is actually emitted in this JSON response.\n- During purely informational Q&A, set 'responseScope: "qa_only"' (when present) and OMIT both 'trainingPlan' and 'recommendedWorkout'.\n- Output 2-4 context-aware 'suggestedFollowUps' when prescribing today's initial workout or proposing a plan (omit during quick mid-workout set logging).`;

  return `${BASE_SYSTEM_INSTRUCTION}${modeDirective}`;
}

type LogEntry = CoachActionRequestDto["recentLogs"][number];

function getDaysSinceLastWorkout(
  logs: LogEntry[],
  sessionStartBoundaryMs: number,
  currentLocalDate: string,
): number | null {
  const pastLogs = logs.filter((log) => Date.parse(log.loggedAt) < sessionStartBoundaryMs);
  if (pastLogs.length === 0) return null;

  let maxMs = 0;
  let lastLocalDate: string | null = null;
  for (const log of pastLogs) {
    const ms = Date.parse(log.loggedAt);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
      lastLocalDate = log.localDate;
    }
  }
  if (!lastLocalDate) return null;

  const todayUtcMs = Date.parse(`${currentLocalDate}T00:00:00Z`);
  const lastUtcMs = Date.parse(`${lastLocalDate}T00:00:00Z`);
  if (!Number.isFinite(todayUtcMs) || !Number.isFinite(lastUtcMs)) return null;

  return Math.max(0, Math.round((todayUtcMs - lastUtcMs) / 86_400_000));
}

function getTrainingPattern(logs: LogEntry[], nowMs: number): string | null {
  const fourWeeksAgoMs = nowMs - 28 * 86_400_000;
  const recentLogs = logs.filter((log) => Date.parse(log.loggedAt) >= fourWeeksAgoMs);
  if (recentLogs.length === 0) return null;

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const dayCounts = new Map<number, number>();
  const seenDates = new Set<string>();
  for (const log of recentLogs) {
    if (seenDates.has(log.localDate)) continue;
    seenDates.add(log.localDate);
    const day = new Date(`${log.localDate}T00:00:00Z`).getUTCDay();
    dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
  }

  const activeDays = [...dayCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort(([a], [b]) => a - b)
    .map(([day]) => dayNames[day]);

  return activeDays.length > 0 ? activeDays.join(",") : null;
}

function formatSetEntry(s: LogEntry): string {
  if (typeof s.distance === "number" && typeof s.reps !== "number") {
    const rpe = typeof s.rpe === "number" ? `@${s.rpe}` : "";
    return `${s.distance}m${rpe}`;
  }
  if (typeof s.duration === "number" && typeof s.reps !== "number") {
    const rpe = typeof s.rpe === "number" ? `@${s.rpe}` : "";
    return `${s.duration}min${rpe}`;
  }
  const reps = typeof s.reps === "number" ? `${s.reps}` : "";
  const weight = typeof s.weight === "number" ? `×${s.weight}` : "";
  const rpe = typeof s.rpe === "number" ? `@${s.rpe}` : "";
  const suffix = typeof s.weight !== "number" && typeof s.reps === "number" ? "r" : "";
  return `${reps}${suffix}${weight}${rpe}`;
}

function compactLogs(logs: LogEntry[]): string {
  if (logs.length === 0) return "(none)";

  const byDateAndPhase = new Map<string, { date: string; isDeload: boolean; logs: LogEntry[] }>();
  for (const log of logs) {
    const isDeload = log.isDeload === true;
    const key = `${log.localDate}#${isDeload ? "deload" : "normal"}`;
    const existing = byDateAndPhase.get(key) ?? {
      date: log.localDate,
      isDeload,
      logs: [],
    };
    existing.logs.push(log);
    byDateAndPhase.set(key, existing);
  }

  const lines: string[] = [];
  for (const { date, isDeload, logs: dayLogs } of byDateAndPhase.values()) {
    lines.push(`${date}${isDeload ? " [deload]" : ""}:`);
    const byExercise = new Map<string, LogEntry[]>();
    for (const log of dayLogs) {
      const safeName = sanitizePromptText(log.exerciseName);
      const existing = byExercise.get(safeName) ?? [];
      existing.push(log);
      byExercise.set(safeName, existing);
    }

    for (const [name, sets] of byExercise) {
      lines.push(`  ${name}: ${sets.map(formatSetEntry).join(", ")}`);
    }
  }

  return lines.join("\n");
}

function getInitialLogsWindow(
  logs: LogEntry[],
  nowMs: number,
): { logs: LogEntry[]; label: string } {
  const filterSince = (days: number) =>
    logs.filter((l) => Date.parse(l.loggedAt) >= nowMs - days * 86_400_000);

  const last2WeeksLogs = filterSince(INITIAL_LOG_WINDOW_DAYS);
  if (last2WeeksLogs.length >= MIN_INITIAL_LOG_ENTRIES) {
    return {
      logs: last2WeeksLogs,
      label: `logs (last ${INITIAL_LOG_WINDOW_DAYS / 7} weeks)`,
    };
  }

  const last4WeeksLogs = filterSince(EXTENDED_LOG_WINDOW_DAYS);
  if (last4WeeksLogs.length >= MIN_INITIAL_LOG_ENTRIES || logs.length <= last4WeeksLogs.length) {
    return {
      logs: last4WeeksLogs,
      label: `logs (last ${EXTENDED_LOG_WINDOW_DAYS / 7} weeks)`,
    };
  }

  return {
    logs: filterSince(90),
    label: "logs (last 13 weeks)",
  };
}

function extractExerciseNamesFromCoachContent(content: string): string[] {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>;
    if (!parsed || !Array.isArray(parsed.recommendedWorkout)) return [];
    const names: string[] = [];
    for (const ex of parsed.recommendedWorkout) {
      if (
        ex &&
        typeof ex === "object" &&
        "exerciseName" in ex &&
        typeof (ex as { exerciseName?: unknown }).exerciseName === "string"
      ) {
        names.push(sanitizePromptText((ex as { exerciseName: string }).exerciseName));
      }
    }
    return names;
  } catch {
    return [];
  }
}

function getRecentExerciseNames(dto: CoachActionRequestDto, nowMs: number): Set<string> {
  const names = new Set<string>();
  const cutoffMs = nowMs - 90 * 86_400_000;

  for (const log of dto.recentLogs) {
    if (Date.parse(log.loggedAt) >= cutoffMs) {
      names.add(sanitizePromptText(log.exerciseName));
    }
  }

  // Planning mode isolates exercise history to real logged sessions — never scrape rejected chat drafts.
  if (dto.mode === "planning") {
    return names;
  }

  for (const msg of dto.previousMessages) {
    if (msg.role !== "coach") continue;
    for (const name of extractExerciseNamesFromCoachContent(msg.content)) {
      names.add(name);
    }
  }
  return names;
}

const TREND_SYMBOL: Record<string, string> = {
  improving: "↑",
  stable: "→",
  plateau: "→",
  dropping: "↓",
};

function formatWorkload(insights: CoachActionRequestDto["insights"]): string {
  const lines: string[] = [];
  if (insights.acwr !== null) lines.push(`acwr: ${insights.acwr.toFixed(2)}`);

  const { fatigue } = insights;
  const lw = fatigue.loadWindow;
  const fatigueParts = [`risk: ${fatigue.riskScore}`, `deload: ${fatigue.shouldDeload}`];
  if (fatigue.decliningExercises) fatigueParts.push(`declining: ${fatigue.decliningExercises}`);
  if (fatigue.activeWeeks != null) fatigueParts.push(`activeWeeks: ${fatigue.activeWeeks}`);
  if (fatigue.proactiveDeloadDue) fatigueParts.push("proactiveDue: true");
  if (fatigue.hasSufficientHistory) fatigueParts.push("sufficient: true");
  if (fatigue.reason) fatigueParts.push(`reason: ${sanitizePromptText(fatigue.reason)}`);
  lines.push(`fatigue: {${fatigueParts.join(", ")}}`);

  if (fatigue.hasSufficientHistory) {
    const s = lw.sets;
    const t = lw.tonnage;
    const sRatio = s.ratioVsPriorAvg !== null ? `, ratio: ${s.ratioVsPriorAvg.toFixed(2)}` : "";
    const tRatio = t.ratioVsPriorAvg !== null ? `, ratio: ${t.ratioVsPriorAvg.toFixed(2)}` : "";
    lines.push("load:");
    lines.push(
      `  sets: {w-3: ${Math.round(s.weekMinus3)}, w-2: ${Math.round(s.weekMinus2)}, w-1: ${Math.round(s.weekMinus1)}, now: ${Math.round(s.current)}, avg: ${Math.round(s.prior3WeekAvg)}${sRatio}}`,
    );
    lines.push(
      `  tonnage: {w-3: ${Math.round(t.weekMinus3)}, w-2: ${Math.round(t.weekMinus2)}, w-1: ${Math.round(t.weekMinus1)}, now: ${Math.round(t.current)}, avg: ${Math.round(t.prior3WeekAvg)}${tRatio}}`,
    );
  }

  const deload = insights.deloadStatus;
  if (deload !== "none") {
    const parts = [`status: ${deload}`];
    if (deload === "completed" && insights.deloadEndsAt) {
      parts.push(`ended: ${sanitizePromptText(insights.deloadEndsAt).slice(0, 10)}`);
    } else if (deload === "active") {
      if (insights.deloadTimeRemainingMs !== null && insights.deloadTimeRemainingMs <= 0) {
        parts.push("targetReached: true");
      } else {
        if (insights.deloadEndsAt) {
          parts.push(`targetEnd: ${sanitizePromptText(insights.deloadEndsAt).slice(0, 10)}`);
        }
        if (insights.deloadTimeRemainingMs !== null) {
          parts.push(`daysLeft: ${Math.ceil(insights.deloadTimeRemainingMs / 86_400_000)}`);
        }
      }
    }
    if (insights.deloadTriggerSnapshot) {
      const safeTriggers = insights.deloadTriggerSnapshot.triggeredBy.map((t) =>
        sanitizePromptText(t),
      );
      parts.push(`triggers: [${safeTriggers.join(",")}]`);
      parts.push(`risk: ${insights.deloadTriggerSnapshot.riskScore}`);
    }
    if (insights.isInPostDeloadReentry) {
      parts.push("reentry: true");
    }
    if (insights.daysSinceDeloadEnd != null) {
      parts.push(`daysSinceEnd: ${insights.daysSinceDeloadEnd}`);
    }
    lines.push(`deload: {${parts.join(", ")}}`);
  }

  return lines.join("\n");
}

function formatMuscles(insights: CoachActionRequestDto["insights"]): string {
  const LANDMARK_SHORT: Record<string, string> = {
    below_MEV: "bMEV",
    at_MEV: "MEV",
    at_MAV: "MAV",
    approaching_MRV: "→MRV",
    above_MRV: ">MRV",
  };

  const lines = [
    "# logged 7d EWMA history — NOT planned weekly sets | sets/direct | landmark | freq | hours | ready | trend",
  ];
  for (const [name, data] of Object.entries(insights.muscleGroups)) {
    if (!data) continue;
    const hours =
      data.hoursSinceLastTrained !== null ? `${Math.round(data.hoursSinceLastTrained)}h` : "—";
    const ready = data.recoveryReady ? "✓" : "✗";
    const trend = data.trendStatus ? (TREND_SYMBOL[data.trendStatus] ?? "?") : "";
    const landmark = LANDMARK_SHORT[data.landmark] ?? data.landmark;
    const parts = [
      `${data.sets}/${data.directSets}`,
      landmark,
      `${data.frequencyPerWeek}x`,
      hours,
      ready,
    ];
    if (trend) parts.push(trend);
    if (data.isTrendOverridden) parts.push("trendOverride");
    lines.push(`${sanitizePromptText(name)}: ${parts.join(" | ")}`);
  }
  return lines.join("\n");
}

type ExerciseE1rmDto = CoachActionRequestDto["insights"]["e1rm"][string];
type ExerciseProgressionDto = NonNullable<ExerciseE1rmDto["progression"]>;

function formatProgressionParts(prog: ExerciseProgressionDto): string[] {
  const parts: string[] = [];
  const rpeSuffix = prog.lastMaxRpe != null ? `@${prog.lastMaxRpe}` : "";
  const repsDisplay = prog.lastReps.length > 0 ? `×[${prog.lastReps.join(",")}]` : "";
  parts.push(`last:${prog.lastWeightKg}kg${repsDisplay}${rpeSuffix}`);
  if (prog.adherence.status !== "no_prior_target") {
    const wasWeight =
      prog.adherence.prescribedWeightKg != null ? `@${prog.adherence.prescribedWeightKg}kg` : "";
    const minReps = prog.adherence.prescribedRepsMin ?? prog.adherence.prescribedRepsMax;
    const maxReps = prog.adherence.prescribedRepsMax ?? prog.adherence.prescribedRepsMin;
    const wasReps =
      minReps != null && maxReps != null
        ? minReps === maxReps
          ? `${minReps}`
          : `${minReps}-${maxReps}`
        : "";
    if (wasReps || wasWeight) {
      parts.push(`was:${wasReps}${wasWeight}`);
    }
    parts.push(`adh:${prog.adherence.status}`);
  }
  const targetDetail =
    prog.lastReps.length > 0
      ? `(${prog.targetRepMin}-${prog.targetRepMax},RPE${prog.targetRpe})`
      : `(RPE${prog.targetRpe})`;
  const nextLoadToken =
    prog.action === "deload" && prog.prescribedWeightKg <= 0
      ? "BW"
      : `${prog.prescribedWeightKg}kg`;
  parts.push(`NEXT:${prog.action.toUpperCase()}@${nextLoadToken}${targetDetail}`);
  return parts;
}

function formatTrendParts(data: ExerciseE1rmDto): string | null {
  const trendSlice = data.trend.slice(-3);
  const trendParts = trendSlice.map((e1rm, i) => {
    const dateOffset = data.trendDates.length - trendSlice.length + i;
    const trendDate = data.trendDates[dateOffset];
    if (!trendDate) return `${e1rm}`;
    return `${sanitizePromptText(trendDate).slice(5, 10)}→${e1rm}`;
  });
  return trendParts.length > 0 ? `trend:${trendParts.join(" ")}` : null;
}

function formatSingleExerciseLine(
  safeName: string,
  data: ExerciseE1rmDto,
  weeklySets: number | undefined,
): string {
  const parts: string[] = [];
  if (data.e1rm > 0) parts.push(`e1rm:${data.e1rm}`);
  if (data.primaryMuscle) parts.push(`muscle:${sanitizePromptText(data.primaryMuscle)}`);
  if (weeklySets) parts.push(`wk:${weeklySets}`);

  if (data.progression) {
    parts.push(...formatProgressionParts(data.progression));
  } else if (data.rpeOverloadReady) {
    parts.push("rpe_trigger:overload_ready");
  } else if (data.bestRPE != null) {
    parts.push(`rpe:${data.bestRPE}`);
  }

  if (data.swapRecommended) parts.push("SWAP");
  else if (data.plateau) parts.push("PLATEAU");

  if (data.targetWeightHyp)
    parts.push(`hyp:${data.targetWeightHyp.low}-${data.targetWeightHyp.high}`);
  if (data.targetWeightStr)
    parts.push(`str:${data.targetWeightStr.low}-${data.targetWeightStr.high}`);
  if (data.e1rm > 0) parts.push(`inc:+${data.progressionIncrementKg}kg`);

  const trendStr = formatTrendParts(data);
  if (trendStr) parts.push(trendStr);

  return `${safeName}: ${parts.join(" ")}`;
}

function formatExercises(
  dto: CoachActionRequestDto,
  recentExerciseNames: Set<string>,
  nowMs: number,
): string {
  const sevenDaysAgoMs = nowMs - 7 * 86_400_000;
  const weeklyCounts = new Map<string, number>();
  for (const log of dto.recentLogs) {
    if (log.isDeload) continue;
    if (Date.parse(log.loggedAt) >= sevenDaysAgoMs) {
      const safeName = sanitizePromptText(log.exerciseName);
      weeklyCounts.set(safeName, (weeklyCounts.get(safeName) ?? 0) + 1);
    }
  }

  const lines: string[] = [];
  for (const [rawName, data] of Object.entries(dto.insights.e1rm)) {
    const safeName = sanitizePromptText(rawName);
    if (recentExerciseNames.size > 0 && !recentExerciseNames.has(safeName)) continue;
    lines.push(formatSingleExerciseLine(safeName, data, weeklyCounts.get(safeName)));
  }

  return lines.join("\n");
}

function formatExerciseRepsOrDuration(ex: PlannedExercise): string {
  if (ex.targetDistanceMeters != null) return `${ex.targetDistanceMeters}m`;
  if (ex.targetDurationSeconds != null) return `${ex.targetDurationSeconds}s`;
  const minReps = ex.targetRepsMin ?? ex.targetRepsMax;
  const maxReps = ex.targetRepsMax ?? ex.targetRepsMin;
  if (minReps != null && maxReps != null) {
    return minReps === maxReps ? `${minReps}` : `${minReps}-${maxReps}`;
  }
  return "";
}

function formatPromptExerciseLoad(
  ex: Pick<PlannedExercise, "loadType" | "targetWeightKg">,
): string {
  if (ex.loadType === "none") return "";
  if (ex.loadType === "bodyweight") return "@BW";
  if (ex.loadType === "weighted_bodyweight") {
    return ex.targetWeightKg && ex.targetWeightKg > 0 ? `@BW+${ex.targetWeightKg}kg` : "@BW";
  }
  return ex.targetWeightKg && ex.targetWeightKg > 0 ? `@${ex.targetWeightKg}kg` : "";
}

function formatPlanDeloadTargetSuffix(
  ex: PlannedExercise,
  progressionLookup: ReadonlyMap<string, ExerciseProgressionDto>,
): string {
  if (isCardioOrMobilityExercise(ex)) return "";

  const deloadSets = computeDeloadTargetSets(ex.targetSets);
  const repsStr = formatExerciseRepsOrDuration(ex);
  const prog = progressionLookup.get(normalizeExerciseLookupKey(ex.exerciseName));

  let weightPart = "";
  if (ex.loadType === "bodyweight") {
    weightPart = " @BW";
  } else if (ex.loadType !== "none") {
    const isWeightedBw = ex.loadType === "weighted_bodyweight";
    const opts = isWeightedBw ? { bypassLightHold: true, allowZeroFloor: true } : undefined;
    const stepMeta = {
      equipmentType: ex.equipmentType,
      movementPattern: ex.movementPattern,
      isPairedDumbbell: ex.isPairedDumbbell,
      isUnilateral: ex.isUnilateral,
    };
    if (prog?.action === "deload" && prog.lastWeightKg > 0) {
      if (isWeightedBw) {
        const stepKg = prog.stepKg || resolveFallbackDeloadStepKg(stepMeta, prog.lastWeightKg);
        const deloadKg = computeDeloadLoadKg(prog.lastWeightKg, stepKg, opts);
        weightPart = deloadKg > 0 ? ` @BW+${deloadKg}kg` : " @BW";
      } else if (prog.prescribedWeightKg > 0) {
        weightPart = ` @${prog.prescribedWeightKg}kg`;
      }
    } else if (ex.targetWeightKg && ex.targetWeightKg > 0) {
      const fallbackDeloadKg = computeFallbackDeloadLoadKg(stepMeta, ex.targetWeightKg, opts);
      if (isWeightedBw) {
        weightPart = fallbackDeloadKg > 0 ? ` @BW+${fallbackDeloadKg}kg` : " @BW";
      } else {
        weightPart = ` @${fallbackDeloadKg}kg`;
      }
    }
  }

  return ` → DELOAD_TARGET: ${deloadSets}×${repsStr}${weightPart} @RPE6.5`;
}

function formatPlanExercise(
  ex: PlannedExercise,
  deloadProgressionLookup?: ReadonlyMap<string, ExerciseProgressionDto>,
): string {
  const repsStr = formatExerciseRepsOrDuration(ex);

  const parts = [`${ex.targetSets}×${repsStr}`];
  const loadToken = formatPromptExerciseLoad(ex);
  if (loadToken) parts.push(loadToken);
  if (ex.targetRpe) parts.push(`@RPE${ex.targetRpe}`);
  if (ex.restSeconds) parts.push(`${ex.restSeconds}s`);
  if (ex.supersetId) parts.push(`[SS:${sanitizePromptText(ex.supersetId)}]`);
  if (ex.notes) parts.push(`(${sanitizePromptText(ex.notes)})`);
  const deloadSuffix = deloadProgressionLookup
    ? formatPlanDeloadTargetSuffix(ex, deloadProgressionLookup)
    : "";
  return `  ${sanitizePromptText(ex.exerciseName)}: ${parts.join(" ")}${deloadSuffix}`;
}

function formatPlanMetricsHeader(
  sessions: readonly PlannedSession[],
  sessionMinsHint?: number,
): string[] {
  if (sessions.length === 0) return [];

  const sessionEstimatedMinutes: Record<string, number> = {};
  for (const { session, ordinal } of withSessionOrdinals(sessions)) {
    const slotId = sanitizePromptText(resolveSessionSlotId(session, ordinal));
    sessionEstimatedMinutes[slotId] = estimateSessionDurationMinutes(session, sessionMinsHint);
  }
  const weeklySets = computePlannedWeeklyMuscleSets(sessions);
  return formatPlanMetricsLines(sessionEstimatedMinutes, weeklySets);
}

function formatPlanForPrompt(
  plan: NonNullable<CoachActionRequestDto["activePlan"]>,
  completedKeys: ReadonlySet<string>,
  isDeloadActive = false,
  e1rm?: CoachActionRequestDto["insights"]["e1rm"],
  sessionMinsHint?: number,
): string {
  const lines: string[] = [
    `cycle: ${plan.cycleWeeks}w, created: ${sanitizePromptText(plan.createdAt).slice(0, 10)}`,
    ...formatPlanMetricsHeader(plan.sessions, sessionMinsHint),
  ];
  const progressionLookup = new Map<string, ExerciseProgressionDto>();
  if (isDeloadActive && e1rm) {
    for (const [name, entry] of Object.entries(e1rm)) {
      if (entry.progression) {
        progressionLookup.set(normalizeExerciseLookupKey(name), entry.progression);
      }
    }
  }

  for (const { session, ordinal } of withSessionOrdinals(plan.sessions)) {
    const slotId = resolveSessionSlotId(session, ordinal);
    let marker = "";
    let isNextDeloadSession = false;
    if (plan.nextUncompletedSessionKey && slotId === plan.nextUncompletedSessionKey) {
      marker = isDeloadActive
        ? " [NEXT_SESSION] (use exact DELOAD_TARGET values below)"
        : " [NEXT_SESSION]";
      isNextDeloadSession = isDeloadActive;
    } else if (completedKeys.has(slotId)) {
      marker = " [DONE]";
    }

    const label = sanitizePromptText(session.sessionLabel);
    const focus = sanitizePromptText(session.focusDescription);
    lines.push(`${sanitizePromptText(slotId)} ${label} (${focus}):${marker}`);
    for (const ex of session.exercises) {
      lines.push(formatPlanExercise(ex, isNextDeloadSession ? progressionLookup : undefined));
    }
  }

  return lines.join("\n");
}

function formatPendingProposalForPrompt(
  proposal: NonNullable<CoachActionRequestDto["pendingProposal"]>,
  sessionMinsHint?: number,
): string {
  const lines: string[] = [
    `cycle: ${proposal.cycleWeeks}w (unapplied draft — athlete has not adopted yet)`,
    ...formatPlanMetricsHeader(proposal.sessions, sessionMinsHint),
  ];

  for (const { session, ordinal } of withSessionOrdinals(proposal.sessions)) {
    const slotId = sanitizePromptText(resolveSessionSlotId(session, ordinal));
    const label = sanitizePromptText(session.sessionLabel);
    const focus = sanitizePromptText(session.focusDescription);
    lines.push(`${slotId} ${label} (${focus}):`);
    for (const ex of session.exercises) {
      lines.push(formatPlanExercise(ex));
    }
  }

  return lines.join("\n");
}

const PRIOR_PLAN_TEXT_FIELDS = ["notes", "supersetId", "primaryMuscle"] as const;

const PRIOR_PLAN_NUMBER_FIELDS = [
  "targetRepsMin",
  "targetRepsMax",
  "targetDurationSeconds",
  "targetDistanceMeters",
  "targetWeightKg",
  "targetRpe",
  "restSeconds",
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeSecondaryMuscles(
  raw: unknown,
): NonNullable<PlannedExercise["secondaryMuscles"]> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: NonNullable<PlannedExercise["secondaryMuscles"]> = [];
  for (const item of raw) {
    if (!isPlainRecord(item) || typeof item.muscleGroup !== "string") continue;
    const muscleGroup = sanitizePromptText(item.muscleGroup);
    if (!muscleGroup) continue;
    cleaned.push({
      muscleGroup,
      ...(typeof item.contribution === "number" && Number.isFinite(item.contribution)
        ? { contribution: item.contribution }
        : {}),
    });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function sanitizePriorPlanExercise(raw: unknown): PlannedExercise | null {
  if (!isPlainRecord(raw) || typeof raw.exerciseName !== "string") return null;
  const exerciseName = sanitizePromptText(raw.exerciseName);
  if (!exerciseName) return null;

  const targetSets =
    typeof raw.targetSets === "number" && Number.isFinite(raw.targetSets) ? raw.targetSets : 0;
  const sanitized: PlannedExercise = { exerciseName, targetSets };

  for (const field of PRIOR_PLAN_TEXT_FIELDS) {
    const val = raw[field];
    if (typeof val === "string") sanitized[field] = sanitizePromptText(val);
  }
  for (const field of PRIOR_PLAN_NUMBER_FIELDS) {
    const val = raw[field];
    if (typeof val === "number" && Number.isFinite(val)) sanitized[field] = val;
  }
  if (
    raw.targetMetric === "reps" ||
    raw.targetMetric === "duration" ||
    raw.targetMetric === "distance"
  ) {
    sanitized.targetMetric = raw.targetMetric;
  }
  if (
    raw.loadType === "external" ||
    raw.loadType === "bodyweight" ||
    raw.loadType === "weighted_bodyweight" ||
    raw.loadType === "none"
  ) {
    sanitized.loadType = raw.loadType;
  }
  if (typeof raw.isMetabolicProtocol === "boolean") {
    sanitized.isMetabolicProtocol = raw.isMetabolicProtocol;
  }
  const secondaryMuscles = sanitizeSecondaryMuscles(raw.secondaryMuscles);
  if (secondaryMuscles) {
    sanitized.secondaryMuscles = secondaryMuscles;
  }
  return sanitized;
}

function buildPriorPlanSummary(
  previousMessages: CoachActionRequestDto["previousMessages"],
  todayLogs: LogEntry[],
): string | null {
  const coachMessages = previousMessages.filter((m) => m.role === "coach");

  let parsedPlan: { recommendedWorkout: unknown[] } | null = null;
  for (let i = coachMessages.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(coachMessages[i].content) as {
        recommendedWorkout?: unknown;
      };
      if (
        isPlainRecord(parsed) &&
        Array.isArray(parsed.recommendedWorkout) &&
        parsed.recommendedWorkout.length > 0
      ) {
        parsedPlan = { recommendedWorkout: parsed.recommendedWorkout };
        break;
      }
    } catch {
      // ignore non-JSON assistant replies
    }
  }

  if (!parsedPlan) return null;

  const sanitizedWorkout = parsedPlan.recommendedWorkout
    .map(sanitizePriorPlanExercise)
    .filter((ex): ex is PlannedExercise => ex !== null);
  if (sanitizedWorkout.length === 0) return null;

  const todayExercises = new Map<string, number>();
  for (const log of todayLogs) {
    const safeName = sanitizePromptText(log.exerciseName);
    todayExercises.set(safeName, (todayExercises.get(safeName) ?? 0) + 1);
  }

  const lines = sanitizedWorkout.map((ex) => {
    const safeName = ex.exerciseName;
    const done = todayExercises.get(safeName) ?? 0;
    const target = ex.targetSets ?? 0;
    let status: string;
    if (target > 0 && done >= target) status = "✓";
    else if (done > 0) status = `${done}/${target}`;
    else if (target > 0) status = `0/${target}`;
    else status = "pending";

    const parts = [status];
    const targetToken = formatExerciseRepsOrDuration(ex);
    if (targetToken) {
      parts.push(
        ex.targetDistanceMeters != null || ex.targetDurationSeconds != null
          ? targetToken
          : `${targetToken}r`,
      );
    }
    const loadToken = formatPromptExerciseLoad(ex);
    if (loadToken) parts.push(loadToken);
    if (ex.restSeconds) parts.push(`${ex.restSeconds}s`);
    return `  ${safeName}: ${parts.join(" ")}`;
  });

  const jsonText = `prior plan:\n\`\`\`json\n${JSON.stringify(sanitizedWorkout)}\n\`\`\``;
  if (todayLogs.length === 0) return jsonText;
  return `progress:\n${lines.join("\n")}\n\n${jsonText}`;
}

function buildSessionSection(
  dto: CoachActionRequestDto,
  isFirstMessage: boolean,
  nowMs: number,
): string {
  const activePlan = dto.mode === "planning" ? null : (dto.activePlan ?? null);
  const parts: string[] = [
    `date: ${dto.localDate}`,
    `status: ${sanitizePromptText(dto.workoutStatus)}`,
    `phase: ${dto.workoutPhase}`,
  ];

  const restDays =
    getDaysSinceLastWorkout(dto.recentLogs, dto.sessionStartBoundaryMs, dto.localDate) ??
    dto.daysSinceLastLog ??
    null;
  if (restDays !== null) parts.push(`restDays: ${restDays}`);

  if (dto.sessionSelection === "off_plan") {
    parts.push("planStatus: off_plan");
    parts.push("sessionSelection: off_plan");
  } else if (activePlan) {
    parts.push("planStatus: active");
    parts.push(`cycleWeek: ${activePlan.currentWeekNumber}`);
    if (dto.sessionSelection === "swapped") {
      parts.push("sessionSelection: swapped");
    }
  }

  if (isFirstMessage || dto.mode === "planning") {
    const pattern = getTrainingPattern(dto.recentLogs, nowMs);
    if (pattern) parts.push(`pattern: ${pattern}`);
  }

  const p = dto.userProfile;
  const profileParts: string[] = [];
  if (p.age != null) profileParts.push(`age: ${p.age}`);
  if (p.heightCm != null) profileParts.push(`height: ${p.heightCm}`);
  if (p.weightKg != null) profileParts.push(`weight: ${p.weightKg}`);
  if (p.fitnessGoal?.length) profileParts.push(`goal: ${p.fitnessGoal.join(",")}`);
  if (p.fitnessLevel) profileParts.push(`level: ${p.fitnessLevel}`);
  if (p.workoutDaysPerWeek != null) profileParts.push(`days: ${p.workoutDaysPerWeek}`);
  if (p.workoutDurationMinutes != null)
    profileParts.push(`sessionMins: ${p.workoutDurationMinutes}`);
  if (p.workoutLocation) profileParts.push(`location: ${p.workoutLocation}`);
  if (profileParts.length) parts.push(`profile: {${profileParts.join(", ")}}`);

  if (p.equipmentAccess?.length) {
    const safeEquipment = p.equipmentAccess
      .map((item) => sanitizePromptText(item).replace(/\s+/g, " ").replace(/[[\]]/g, "").trim())
      .filter((item) => item.length > 0);
    if (safeEquipment.length > 0) {
      parts.push(`equipment: [${safeEquipment.join(", ")}]`);
    }
  }

  const { focus, maintain } = splitCanonicalMusclePriorities(p.musclePriorities);
  if (focus.length > 0 || maintain.length > 0) {
    const priorityParts: string[] = [];
    if (focus.length > 0) priorityParts.push(`focus: [${focus.join(", ")}]`);
    if (maintain.length > 0) priorityParts.push(`maintain: [${maintain.join(", ")}]`);
    parts.push(`priorities: {${priorityParts.join(", ")}}`);
  }

  parts.push(`locale: ${sanitizePromptText(dto.locale)}`);
  parts.push("units: kg/min/m");
  return `# session\n${parts.join("\n")}`;
}

function formatHistoryMonthBlock(m: CoachActionRequestDto["trainingSummaries"][number]): string {
  const monthKey = `${m.year}-${String(m.month).padStart(2, "0")}`;
  const lines = [`${monthKey} (${m.workoutDays}d):`];

  for (const s of m.exercises) {
    const safeName = sanitizePromptText(s.exerciseName);
    if (!safeName) continue;
    const parts: string[] = [`${s.sets}s`];
    if (s.totalReps) parts.push(`${s.totalReps}r`);
    if (s.maxWeight) parts.push(`max:${s.maxWeight}`);
    if (s.totalVolume && s.totalReps && s.totalReps > 0) {
      parts.push(`avg:${Math.round((s.totalVolume / s.totalReps) * 10) / 10}`);
    }
    lines.push(`  ${safeName}: ${parts.join(" ")}`);
  }

  return lines.join("\n");
}

function buildHistorySection(summaries: CoachActionRequestDto["trainingSummaries"]): string {
  if (summaries.length === 0) return "";

  const sortedMonths = [...summaries]
    .sort((a, b) => a.year - b.year || a.month - b.month)
    .slice(-MAX_HISTORY_MONTHS);

  const monthBlocks: string[] = [];
  let charCount = "# history\n".length;

  // Walk newest -> oldest so char budget truncation keeps recent months intact.
  for (let i = sortedMonths.length - 1; i >= 0; i--) {
    const m = sortedMonths[i];
    if (!m) continue;

    const block = formatHistoryMonthBlock(m);
    const addedLength = block.length + (monthBlocks.length > 0 ? 1 : 0);
    if (monthBlocks.length > 0 && charCount + addedLength > MAX_HISTORY_CHARS) break;

    monthBlocks.unshift(block);
    charCount += addedLength;
  }

  return monthBlocks.length > 0 ? `# history\n${monthBlocks.join("\n")}` : "";
}

function getMidWorkoutNewLogs(
  previousMessages: CoachActionRequestDto["previousMessages"],
  todayLogs: LogEntry[],
): LogEntry[] {
  const coachMessages = previousMessages.filter((m) => m.role === "coach");
  if (coachMessages.length === 0) return [];
  const lastCoach = coachMessages[coachMessages.length - 1];
  const cutoff = lastCoach?.timestamp ? Date.parse(lastCoach.timestamp) : 0;
  return todayLogs.filter((l) => Date.parse(l.loggedAt) > cutoff);
}

function formatCompactE1rmSection(
  dto: CoachActionRequestDto,
  recentExerciseNames: ReadonlySet<string>,
): string {
  return Object.entries(dto.insights.e1rm)
    .filter(([name]) => recentExerciseNames.has(sanitizePromptText(name)))
    .map(([name, d]) => {
      const safeName = sanitizePromptText(name);
      const headerParts: string[] = [];
      if (d.e1rm > 0) headerParts.push(`${d.e1rm}kg`);
      if (d.plateau) headerParts.push("PLATEAU");
      if (d.bestRPE != null) headerParts.push(`@RPE${d.bestRPE}`);
      if (d.progression) {
        const p = d.progression;
        const rpeSuffix = p.lastMaxRpe != null ? `@${p.lastMaxRpe}` : "";
        const repsSuffix = p.lastReps.length > 0 ? `×[${p.lastReps.join(",")}]` : "";
        const targetSuffix =
          p.lastReps.length > 0 ? `(${p.targetRepMin}-${p.targetRepMax})` : `(RPE${p.targetRpe})`;
        headerParts.push(
          `last:${p.lastWeightKg}kg${repsSuffix}${rpeSuffix} NEXT:${p.action.toUpperCase()}@${p.prescribedWeightKg}kg${targetSuffix}`,
        );
      }
      return `${safeName}: ${headerParts.join(" ")}`;
    })
    .join(", ");
}

/**
 * Assembles the coaching prompt with prefix-stable sections first (# session, # goals,
 * # workload, # muscles, # exercises, # program, # history, # logs, # events)
 * and volatile per-turn sections last (# today, # update, # plan, # question)
 * to maximize Gemini context caching across conversation turns.
 */
export function assembleCoachingPrompt(dto: CoachActionRequestDto): string {
  const nowMs = Date.parse(dto.nowIso) || Date.now();
  const isPlanning = dto.mode === "planning";
  const isFirstMessage = dto.previousMessages.length === 0;
  const activePlan = isPlanning ? null : (dto.activePlan ?? null);
  const completedKeys = new Set(dto.completedSessionKeys ?? []);
  const safeQuestion = dto.question ? sanitizePromptText(dto.question) : "";

  const isDeloadActive = dto.insights.deloadStatus === "active";
  const todayLogs = dto.recentLogs.filter(
    (l) =>
      Boolean(l.isDeload) === isDeloadActive &&
      Date.parse(l.loggedAt) >= dto.sessionStartBoundaryMs,
  );
  const recentExerciseNames = getRecentExerciseNames(dto, nowMs);
  const initialWindow = getInitialLogsWindow(dto.recentLogs, nowMs);

  const sections: string[] = [buildSessionSection(dto, isFirstMessage, nowMs)];

  if (isPlanning || isFirstMessage || safeQuestion) {
    const freeInput = dto.userProfile.freeUserInput
      ? sanitizePromptText(dto.userProfile.freeUserInput)
      : "";
    if (freeInput) sections.push(`# goals\n${freeInput}`);
  }

  if (isPlanning || dto.workoutPhase === "planning" || isFirstMessage || safeQuestion) {
    sections.push(`# workload\n${formatWorkload(dto.insights)}`);
    sections.push(`# muscles\n${formatMuscles(dto.insights)}`);
    const exercisesText = formatExercises(dto, recentExerciseNames, nowMs);
    if (exercisesText) {
      sections.push(`# exercises\n${exercisesText}`);
    }
  } else {
    const e1rmCompact = formatCompactE1rmSection(dto, recentExerciseNames);
    if (e1rmCompact) sections.push(`# e1rm\n${e1rmCompact}`);
  }

  if (isPlanning) {
    const { cycleAuditSection, previousCycleSection } =
      buildCycleAuditAndPreviousCycleSections(dto);
    if (cycleAuditSection) sections.push(cycleAuditSection);
    if (previousCycleSection) sections.push(previousCycleSection);
  }

  const omitProgramForOffPlan =
    dto.sessionSelection === "off_plan" && !shouldAllowPlanUpdate(dto.mode, dto.question);
  if (activePlan && !omitProgramForOffPlan) {
    sections.push(
      `# program\n${formatPlanForPrompt(
        activePlan,
        completedKeys,
        dto.insights.deloadStatus === "active",
        dto.insights.e1rm,
        dto.userProfile.workoutDurationMinutes,
      )}`,
    );
  }

  if (isPlanning || isFirstMessage || safeQuestion) {
    const hist = buildHistorySection(dto.trainingSummaries);
    if (hist) sections.push(hist);
  }

  if (isPlanning || isFirstMessage || safeQuestion) {
    const historicalLogs = initialWindow.logs.filter(
      (l) =>
        Date.parse(l.loggedAt) < dto.sessionStartBoundaryMs ||
        Boolean(l.isDeload) !== isDeloadActive,
    );
    if (historicalLogs.length > 0) {
      sections.push(`# ${initialWindow.label}\n${compactLogs(historicalLogs)}`);
    }
  }

  if (dto.events && dto.events.length > 0) {
    sections.push(
      `# events\n${dto.events
        .map(
          (e) =>
            `${sanitizePromptText(e.type)}: ${e.dates.map((d) => sanitizePromptText(d)).join(", ")}`,
        )
        .join("\n")}`,
    );
  }

  // Volatile per-turn sections last for prefix cache stability
  if (todayLogs.length > 0) {
    sections.push(`# today\n${compactLogs(todayLogs)}`);
  }

  if (!isPlanning && dto.pendingProposal && dto.pendingProposal.sessions.length > 0) {
    sections.push(
      `# pending_proposal\n${formatPendingProposalForPrompt(
        dto.pendingProposal,
        dto.userProfile.workoutDurationMinutes,
      )}`,
    );
  }

  if (!isPlanning && dto.previousMessages.length > 0) {
    if (dto.workoutPhase === "mid-workout") {
      const newLogs = getMidWorkoutNewLogs(dto.previousMessages, todayLogs);
      if (newLogs.length > 0) {
        sections.push(`# update\n${compactLogs(newLogs)}`);
      }
    }
    const planSummary = buildPriorPlanSummary(dto.previousMessages, todayLogs);
    if (planSummary) {
      sections.push(`# plan\n${planSummary}`);
    }
  }

  if (safeQuestion) {
    sections.push(`# question\n${safeQuestion}`);
  }

  return sections.join("\n\n");
}

function clampPartText(text: string): string {
  return text.length > MAX_PART_TEXT_LENGTH ? text.slice(0, MAX_PART_TEXT_LENGTH) : text;
}

function totalContentsLength(contents: ConversationContent[]): number {
  return contents.reduce((sum, item) => sum + (item.parts[0]?.text.length ?? 0), 0);
}

function normalizeAlternatingHistory(history: ConversationContent[]): ConversationContent[] {
  const normalized: ConversationContent[] = [];

  for (const turn of history) {
    if (normalized.length === 0 && turn.role !== "user") continue;

    const previous = normalized.at(-1);
    if (previous && previous.role === turn.role) {
      const mergedText = clampPartText(
        `${previous.parts[0]?.text ?? ""}\n\n${turn.parts[0]?.text ?? ""}`.trim(),
      );
      previous.parts = [{ text: mergedText }];
      continue;
    }

    normalized.push({ role: turn.role, parts: [{ text: turn.parts[0]?.text ?? "" }] });
  }

  while (normalized.at(-1)?.role === "user") {
    normalized.pop();
  }

  return normalized;
}

function mapPreviousMessageToContent(
  msg: CoachActionRequestDto["previousMessages"][number],
): ConversationContent {
  if (msg.role === "user") {
    const clean = sanitizePromptText(msg.content);
    return {
      role: "user",
      parts: [
        {
          text: clean || "Please evaluate my workout readiness and recommend today's session.",
        },
      ],
    };
  }

  let text = msg.content;
  try {
    const parsed = JSON.parse(msg.content) as { coachMessage?: unknown };
    if (parsed && typeof parsed.coachMessage === "string") {
      text = parsed.coachMessage;
    }
  } catch {
    // plain text reply
  }

  return {
    role: "model",
    parts: [{ text: sanitizePromptText(text) }],
  };
}

export function buildBoundedConversationContents(
  previousMessages: CoachActionRequestDto["previousMessages"],
  currentPrompt: string,
): ConversationContent[] {
  const activeText = clampPartText(currentPrompt);
  const historyCharBudget = MAX_TOTAL_CONVERSATION_CHARS - activeText.length;
  let remainingChars = historyCharBudget;
  const maxHistoryItems = MAX_CONVERSATION_TURNS - 1;

  const recentCandidates = previousMessages.slice(-maxHistoryItems);
  const keptHistory: ConversationContent[] = [];

  for (let i = recentCandidates.length - 1; i >= 0; i--) {
    const mapped = mapPreviousMessageToContent(recentCandidates[i]);
    const partText = clampPartText(mapped.parts[0]?.text ?? "");
    if (partText.length > remainingChars) break;
    remainingChars -= partText.length;
    keptHistory.unshift({
      role: mapped.role,
      parts: [{ text: partText }],
    });
  }

  const normalized = normalizeAlternatingHistory(keptHistory);
  while (normalized.length > 0 && totalContentsLength(normalized) > historyCharBudget) {
    normalized.shift();
    if (normalized[0]?.role === "model") {
      normalized.shift();
    }
  }

  return [...normalized, { role: "user", parts: [{ text: activeText }] }];
}
