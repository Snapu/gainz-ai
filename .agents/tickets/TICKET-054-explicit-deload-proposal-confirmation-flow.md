# 54: Explicit DeloadProposal Confirmation Flow & Removal of Deload Intent Regexes

**Parent:** [52: Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-052-spec-structured-exercise-schemas-and-coaching-contracts.md)  
**What to build:** Replace silent chat-triggered deload auto-activation and all four English/German deload intent regexes with an explicit, user-authorized `DeloadProposal` confirmation card in Coach chat (mirroring `PlanProposal`) that presents the coach's short rationale and deterministic protocol summary, protects in-progress workouts with an inline confirmation guard, and activates `DeloadPhase` + 0 ms `DeloadOverlay` projection on a single deliberate tap.

**Blocked by:** None (can start immediately)

**Status:** done

## Acceptance Criteria

- [ ] `startDeload` is removed from `CoachingAdvice`, client ACLs, Edge schemas, post-processing, and store auto-activation, replaced by an optional flat `deloadProposal` (`{ reason: string }`) positioned after `coachMessage` and `scratchpad` in `propertyOrdering` so SSE streaming TTFT is preserved (empty/whitespace `reason` stripped to `undefined` in Zod).
- [ ] The Edge Function exposes `deloadProposal` in `execution` mode whenever `deloadStatus !== "active"` and the turn is not an automated `PostDeloadReentry` turn, with zero text-regex gating on the athlete's question; prompt guidance restricts proposals to systemic fatigue, overreaching, prolonged blocks, or general recovery (directing acute illness to rest days and localized injuries to pain-modified substitutions).
- [ ] All four EN/DE deload intent regexes, the negated/skeptical deload guard, and all `startingDeload` post-processing branches are deleted (`isDeloadTurn` simplifies strictly to `deloadStatus === "active"`), and `DeloadStripGuardrailOverride["reasonCode"]` narrows to `"active_deload"`.
- [ ] `CoachingMessage` persists `deloadProposalAcceptedAt`, and `DeloadProposalStatus` (`pending` | `accepted` | `superseded`) keeps only the latest proposal `pending` while no `DeloadPhase` is active and no `DeloadPhase` (active, completed, or canceled) has `startedAt >= message.timestamp`, preventing canceled deloads from resurrecting older proposals.
- [ ] `DeloadProposalCard` renders in Coach chat **above** any sibling `recommendedWorkout` on the same message using `PlanProposalCard` design tokens (status `UiBadge` with `uppercase tracking-wider`, 1-line rationale, approximate deterministic protocol summary `~45% sets · ~10% load · RPE 6.5 · 7 days`, 1-tap **Start Deload** CTA with inline mid-workout confirmation when non-deload sets were already logged on the current `TrainingDay`, no explicit Dismiss button, and an **Open in Train Tab** link with `ArrowRight` when `accepted`, localized in DE and EN).
- [ ] Accepting `DeloadProposal` invokes an explicit store action resolving triggers as `triggeredBy.length > 0 ? triggeredBy : deloadCheckIn.due ? ["accumulatedWeeks"] : ["manual"]`, activates `DeloadPhase` immediately, projects today's workout and `PlanTab` via `DeloadOverlay` in 0 ms without a follow-up AI request, and immediately flips any sibling `recommendedWorkout` on that same message to stale (`before_deload`).
- [ ] Dedicated component, store, and Edge handler tests cover skeptical/negated/automated turns, mid-workout confirmation, cancel-deload superseding, trigger provenance, and sibling workout staleness; all unit, Deno edge, contract-parity, type-check, lint, and DDD architecture-boundary tests pass.
