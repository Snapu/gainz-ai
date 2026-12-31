# 47: Gemini Structured Output Schema Constraints for Exercise Prescriptions

**Parent:** [Structured Exercise Schemas & Language-Independent Coaching Contracts](./TICKET-046-wayfinder-structured-exercise-schemas-and-coaching-contracts.md)  
**Labels:** `wayfinder:research`  
**Status:** closed  
**Assignee:** Antigravity  
**Blocked by:** _(none)_

## Question

Before locking in the v3 structured exercise schema for `PlannedExercise`, `recommendedWorkout`, and `classify`, verify against primary Google Gemini API documentation and the current `supabase/functions/_shared/gemini.ts` / `supabase/functions/ai-coach/schemas.ts` implementation:

1. **JSON Schema feature support in `responseJsonSchema`** for `gemini-3.8-flash` and `gemini-2.5-flash`:
   - Are discriminated unions (`anyOf` / `oneOf` with `const` or single-value `enum`) reliably supported in `responseJsonSchema`, or do flat objects with a discriminator `enum` + optional/nullable sibling fields avoid schema-complexity rejections?
   - Is string `pattern` supported reliably, or are explicit integer fields (`targetRepsMin`, `targetRepsMax` with `minimum`/`maximum`) safer and better supported?
   - How does `propertyOrdering` interact with `anyOf` or nested objects (critical because `schemas.ts` relies on plan-first `propertyOrdering`)?
2. **Schema size & nesting limits:** What documented limits (property count, nesting depth, union branch count, enum size) exist on Gemini Structured Outputs that could affect `TrainingPlan` + `recommendedWorkout` + `deloadProposal` in a single response schema?
3. **`classify` action impact:** Does expanding the `classify` response schema (`classify.ts`) to emit `equipmentType`, `movementPattern`, and dumbbell load distribution per exercise stay well within Gemini Structured Output limits for batches of unknown exercise names?

## Resolution

Verified against primary Google Gemini API documentation (`ai.google.dev`, Google Developers Blog Nov 2025, Vertex AI docs) and the current `v1beta` `responseJsonSchema` implementation (`gemini.ts`, `schemas.ts`, `classify.ts` running `gemini-3.8-flash` / `gemini-3.5-flash-lite` with `gemini-2.5*` compatibility). Full source-cited report: [Gemini Structured Output Schema Constraints](../../docs/research/gemini-structured-output-schema-constraints.md).

- **Flat `enum` discriminator > `anyOf`/`oneOf`:** `responseJsonSchema` supports `anyOf` (treating `oneOf` identically), does **not** support `const`, ignores `anyOf` next to sibling `type`/`properties`, and multiplies compiled FSM states across both inline copies of `PlannedExercise`. Use flat `enum` discriminators + optional sibling fields in Gemini's schema and narrow to discriminated unions in Zod (`parseCoachingAdviceResponse`).
- **Explicit integers > string `pattern`:** String `pattern` (plus `minLength`/`maxLength`/`uniqueItems`/`multipleOf`) is unsupported/silently ignored in `responseJsonSchema`. Numeric `minimum`/`maximum` are enforced but increase FSM states; use explicit `type: "integer"` / `"number"` fields with bounds documented in `description` and enforced strictly in Zod.
- **`propertyOrdering` & key order:** Gemini 2.5+/3.x natively preserves `properties` key insertion order and also supports `propertyOrdering` on object nodes (cannot wrap `anyOf`). Fix the existing mismatch in `schemas.ts` (where `trainingPlan` is appended last in `properties` but listed first in `propertyOrdering`) so both orders match identically, and keep the root schema a flat `object` for SSE streaming.
- **Complexity limits (`TrainingPlan` + `recommendedWorkout` + `deloadProposal`):** Limits are dynamic FSM state budgets (`400 INVALID_ARGUMENT`, non-retryable in `gemini.ts`), driven by nesting depth, `anyOf` branching, `minItems`/`maxItems`, numeric bounds, and large enums. Staying flat at depth 4 with small enums (<= 12) and no `anyOf`/`minItems`/`maxItems` keeps v3 safely within budget.
- **`classify` expansion:** Adding 3 flat fields (`equipmentType`, `movementPattern`, dumbbell load distribution) has negligible FSM impact (depth 2, 7 flat properties, independent of batch length), **but** increases per-item output size to ~75–100 tokens — batches above ~40–50 exercises risk `MAX_TOKENS` under `classify.ts`'s `maxOutputTokens: 4096` cap (DTO allows 100), so chunk batches or raise `maxOutputTokens`.
