# Gemini Structured Output Schema Constraints

**Date:** 2026-12-30  
**Ticket:** [TICKET-047: Gemini Structured Output Schema Constraints for Exercise Prescriptions](../../.agents/tickets/TICKET-047-gemini-structured-output-schema-constraints.md)  
**Parent Map:** [TICKET-046: Structured Exercise Schemas & Language-Independent Coaching Contracts](../../.agents/tickets/TICKET-046-wayfinder-structured-exercise-schemas-and-coaching-contracts.md)  
**Scope:** Primary-source verification of Google Gemini API Structured Outputs (`responseJsonSchema`) constraints for Gainz AI's v3 `PlannedExercise`, `recommendedWorkout`, `deloadProposal`, and `classify` schemas.

---

## Executive Summary

1. **Prefer flat objects + `enum` discriminator over `anyOf`/`oneOf` discriminated unions inside `PlannedExercise`.** While `responseJsonSchema` supports `anyOf` (and treats `oneOf` identically to `anyOf`), `const` is **not** supported, sibling `type`/`properties` next to `anyOf` are silently ignored, and union branching multiplies constrained-decoding finite-state-machine (FSM) states across both inline copies of `PlannedExercise` (`trainingPlan` + `recommendedWorkout`). Emit a flat `enum` discriminator with optional sibling fields in Gemini's schema and parse into a strict TypeScript discriminated union in Zod (`parseCoachingAdviceResponse`).
2. **Use explicit `integer` fields instead of string `pattern` regexes, and keep numeric bounds in descriptions + Zod.** String `pattern` (along with `minLength`, `maxLength`, `uniqueItems`, `multipleOf`) is unsupported / silently ignored in `responseJsonSchema` constrained decoding. Numeric `minimum`/`maximum` are supported and enforced, **but** add FSM states per constrained property — continuing Gainz AI's existing pattern of `type: "integer"` + bounds in `description` + strict Zod validation avoids unnecessary FSM state growth.
3. **Align `properties` key insertion order with `propertyOrdering` (fix existing mismatch in `schemas.ts`).** Gemini 2.5+ and 3.x models preserve `properties` key insertion order natively in `responseJsonSchema` and also recognize the Gemini-specific `propertyOrdering` array. Today `createCoachingAdviceJsonSchema()` inserts `trainingPlan` **last** in `properties` while placing it **first** in `propertyOrdering`. Building `properties` in the exact same order as `propertyOrdering` guarantees plan-first ordering under both implicit and explicit ordering paths, and keeping the root schema a single flat `object` (no root `anyOf`) preserves incremental SSE streaming (`extractCoachMessageSoFar`, `hasTopLevelObjectField`).
4. **Expanding `TrainingPlan` + `recommendedWorkout` + `deloadProposal` is safe if kept flat and free of heavy array/numeric/union constraints.** Gemini enforces a dynamic FSM state-machine ceiling (rejecting with non-retryable HTTP `400 INVALID_ARGUMENT`) rather than fixed public property/depth quotas. Keeping nesting at depth 4, enums small (<20 values), and omitting `anyOf`/`minItems`/`maxItems`/`minimum`/`maximum` stays comfortably within budget.
5. **Expanding `classify` (`classify.ts`) has negligible schema-complexity impact, but hits an output-token bottleneck (`maxOutputTokens: 4096`) on large batches.** FSM size depends only on schema shape, not runtime batch size. Adding 3 flat enum/boolean fields (`equipmentType`, `movementPattern`, dumbbell load distribution) brings `classifications[]` items to 7 flat fields at depth 2. However, `classifyActionRequestDtoSchema` allows up to 100 exercises while `executeClassifyAction` caps `maxOutputTokens` at `4096` (~75–100 output tokens/item after expansion -> truncation / `MAX_TOKENS` above ~40–50 exercises).

---

## Current Codebase Baseline

Verified directly against the repository:

| Component | Current Implementation | File |
| --- | --- | --- |
| REST API endpoint & schema field | `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` / `:streamGenerateContent?alt=sse` with `generationConfig.responseMimeType = "application/json"` and `generationConfig.responseJsonSchema` (mutually exclusive with OpenAPI `responseSchema`). | [gemini.ts](../../supabase/functions/_shared/gemini.ts#L3-L10), [gemini.ts](../../supabase/functions/_shared/gemini.ts#L269-L280) |
| Active models | `PLANNING_MODELS` & `EXECUTION_MODELS`: `["gemini-3.8-flash", "gemini-3.5-flash-lite"]`; `CLASSIFICATION_MODELS`: `["gemini-3.5-flash-lite", "gemini-3.8-flash"]`. (`gemini-2.5*` legacy config branch still exists for `temperature`/`topP`/`thinkingBudget`.) | [gemini.ts](../../supabase/functions/_shared/gemini.ts#L6-L10), [gemini.ts](../../supabase/functions/_shared/gemini.ts#L223-L238) |
| HTTP 400 error handling | `isRetryableStatus()` retries only `404`, `429`, `>= 500`. Any schema-complexity `400 INVALID_ARGUMENT` throws `NonRetryableModelError(400)` immediately without fallback. | [gemini.ts](../../supabase/functions/_shared/gemini.ts#L45-L47), [gemini.ts](../../supabase/functions/_shared/gemini.ts#L317-L321) |
| `CoachingAdvice` schema shape | Depth 4 (`root` -> `trainingPlan` -> `sessions[]` -> `exercises[]` -> `secondaryMuscles[]`). `buildExerciseProperties()` defines 17 properties (3 enums: 12 muscles, 8 movement patterns, 6 equipment stations; plus 3-value `prescriptionMode`) and is embedded inline in both `recommendedWorkout` and `trainingPlan`. Uses **zero** `anyOf`, `minItems`, `maxItems`, `minimum`, `maximum`, or `pattern`; all numeric bounds are enforced in Zod (`parseCoachingAdviceResponse`). | [schemas.ts](../../supabase/functions/ai-coach/schemas.ts#L441-L658), [schemas.ts](../../supabase/functions/ai-coach/schemas.ts#L959-L1044) |
| `propertyOrdering` usage | Root `CoachingAdvice` sets explicit `propertyOrdering` (plan-first in `planning` / `allowPlanUpdate`, `coachMessage`-first otherwise), while `properties.trainingPlan` is appended last in the JS object. | [schemas.ts](../../supabase/functions/ai-coach/schemas.ts#L597-L657) |
| `classify` schema & limits | Depth 2 (`classifications[]` -> item -> `secondaryMuscles[]`), 4 properties per item, 1 enum (`muscleGroupsList`). Input DTO allows `0–100` exercise names; `executeClassifyAction` runs with `maxOutputTokens: 4096`, `timeoutMs: 30_000`, `thinkingConfig: { level: "minimal", includeThoughts: false }`. | [schemas.ts](../../supabase/functions/ai-coach/schemas.ts#L390-L394), [schemas.ts](../../supabase/functions/ai-coach/schemas.ts#L914-L957), [classify.ts](../../supabase/functions/ai-coach/classify.ts#L50-L63) |

---

## Detailed Findings

### 1. JSON Schema Feature Support in `responseJsonSchema` (Gemini 2.5+ & Gemini 3.x)

Google's Gemini API exposes two mutually exclusive `GenerationConfig` schema parameters ([Generate Content API Reference](https://ai.google.dev/api/generate-content), [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output)):

- **`responseSchema`**: Gemini's native OpenAPI 3.0 subset (`Schema` proto); does not support `$ref`/`$defs`.
- **`responseJsonSchema`**: Standard JSON Schema support rolled out across all actively supported Gemini models (Gemini 2.5+ and Gemini 3.x) ([Google Developers Blog — Improving Structured Outputs in the Gemini API, Nov 5, 2025](https://blog.google/technology/developers/gemini-api-structured-outputs/)). Gainz AI already uses `responseJsonSchema`.

#### 1a. Discriminated Unions (`anyOf` / `oneOf`) vs. Flat Objects with `enum` Discriminator

| Feature | Verified Gemini `responseJsonSchema` Behavior | Source |
| --- | --- | --- |
| `anyOf` | Supported for unions, conditional branches, and nullable types (`type: "null"`). Branches must be standalone, self-contained schemas. | [Google Developers Blog (Nov 2025)](https://blog.google/technology/developers/gemini-api-structured-outputs/), [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output) |
| `oneOf` | Treated **identically** to `anyOf` by the constrained-decoding compiler; mutual exclusivity is not strictly enforced. | [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output) |
| `const` | **Not supported** in Gemini's constrained-decoding subset. Workaround requires single-value `"enum": ["literal"]`. | [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output) |
| `anyOf`/`oneOf` with sibling `type`/`properties` | **Silently ignored** when placed on a node that also declares a sibling `type` (e.g., `"type": "object"` with `properties`). | [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output) |
| `allOf` | **Ignored** by constrained decoding. | [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output) |
| `$ref` / `$defs` | Supported in `responseJsonSchema` (for modular/recursive schemas); still expands into the compiled FSM. | [Generate Content API Reference](https://ai.google.dev/api/generate-content), [Google Developers Blog (Nov 2025)](https://blog.google/technology/developers/gemini-api-structured-outputs/) |

**Design implication for Gainz AI:**  
Using `anyOf` discriminated unions for load prescription (e.g., `external_kg | bodyweight | bodyweight_plus_kg | ...`) **and** target metric (e.g., `reps | duration | distance`) inside `PlannedExercise` has three concrete drawbacks:
1. Each `anyOf` introduces an extra object nesting layer (pushing `CoachingAdvice` from depth 4 to depth 5+) and multiplies compiled FSM branching states across **both** `trainingPlan.sessions[].exercises[]` and `recommendedWorkout[]`.
2. Because `const` is unsupported, every union branch must encode its discriminator as a single-value `enum`, and because `oneOf` behaves like `anyOf`, mutual exclusivity still requires Zod validation anyway.
3. Google's official schema-simplification guidance explicitly recommends flattening nested objects and avoiding high-branching `anyOf` trees when schemas are large ([Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output)).

**Recommendation:** Model load prescription and target metric in `responseJsonSchema` as **flat properties on `PlannedExercise`** using a small required `enum` discriminator + optional sibling scalar fields (e.g., `loadKind` + optional `targetWeightKg` / `dumbbellLoadMode`; `metricKind` + optional `targetRepsMin` / `targetRepsMax` / `targetDurationSeconds` / `targetDistanceMeters`), then parse and narrow into strict TypeScript discriminated unions at the Zod ACL boundary (`parseCoachingAdviceResponse`).

---

#### 1b. String `pattern` vs. Explicit Integer Fields (`minimum` / `maximum`)

| Keyword | Enforced by `responseJsonSchema`? | Notes & Source |
| --- | --- | --- |
| `pattern` | **Not reliably enforced / unsupported in `responseJsonSchema`** | Although the legacy OpenAPI `Schema` proto exposes a `pattern` field ([API Reference](https://ai.google.dev/api/caching)), Gemini's `responseJsonSchema` constrained-decoding guide lists regex/string-length validation keywords (`pattern`, `minLength`, `maxLength`, `multipleOf`, `uniqueItems`, `minProperties`, `maxProperties`) as unsupported and silently stripped/ignored during request normalization ([Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output)). |
| `type: "integer"` / `"number"` | **Enforced** | Natively enforced token-by-token by constrained decoding ([Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output)). |
| `minimum` / `maximum` | **Enforced** (with FSM state cost) | Supported and actively enforced on numeric/integer fields in `responseJsonSchema`, **but** Google explicitly warns that extensive numeric range constraints expand the compiled FSM state space and can trigger `400 INVALID_ARGUMENT` on large schemas ([Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output), [Google Developers Blog (Nov 2025)](https://blog.google/technology/developers/gemini-api-structured-outputs/)). |

**Recommendation:**
- **Never use string `pattern`** to constrain rep ranges (`"8-12"`) or weights (`"60kg"`). Replace free-text `targetReps` / `targetWeight` with explicit typed numeric fields (`targetRepsMin: integer`, `targetRepsMax: integer`, `targetWeightKg: number`, etc.).
- **Preserve Gainz AI's current low-FSM convention:** Declare `type: "integer"` / `type: "number"` in `responseJsonSchema`, document the allowed range in `description`, and enforce exact numeric bounds + cross-field invariants (`targetRepsMin <= targetRepsMax`, `>= 0` vs `> 0`) in Zod (`parseCoachingAdviceResponse`). Only add `minimum`/`maximum` in `responseJsonSchema` if a specific field demonstrably hallucinates out-of-range numbers and passes live integration testing without FSM errors.

---

#### 1c. `propertyOrdering` and Interaction with `anyOf` / Nested Objects

Primary-source behavior:
- **Implicit key ordering (Gemini 2.5+ & 3.x):** Starting with Gemini 2.5 models, the API natively preserves the exact order of keys as declared in each object's `properties` map ([Google Developers Blog (Nov 2025)](https://blog.google/technology/developers/gemini-api-structured-outputs/), [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output)).
- **Explicit `propertyOrdering`:** A Gemini-specific non-standard JSON Schema extension (`string[]`) supported on object schemas to dictate exact property emission order ([Generate Content API Reference](https://ai.google.dev/api/generate-content), [Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output)). Because it is non-standard, strict third-party JSON Schema validators (e.g., Ajv strict mode / Genkit) reject it as an unknown keyword (`googleapis/js-genai` / ecosystem docs).
- **Interaction with nested objects and `anyOf`:**
  - `propertyOrdering` scopes only to the specific `type: "object"` schema node where it is declared; nested objects must either declare keys in the desired order or carry their own `propertyOrdering`.
  - `propertyOrdering` **cannot** be placed on an `anyOf` wrapper node (which has no `properties` map of its own); each object branch inside `anyOf` would have to manage its own ordering independently.

**Critical Codebase Finding (`supabase/functions/ai-coach/schemas.ts:597-657`):**  
In `createCoachingAdviceJsonSchema()`, the root `properties` object is currently constructed with `coachMessage` first and `trainingPlan` appended **last** (`properties.trainingPlan = ...`), while `propertyOrdering` places `"trainingPlan"` **first** in `planning` and `allowPlanUpdate` modes.
- **Actionable fix for v3:** Build the root `properties` object in the **exact same key order** as `propertyOrdering` (putting `trainingPlan` first when `mode === "planning"` or `allowPlanUpdate === true`), while keeping explicit `propertyOrdering` intact. That guarantees plan-first output under both Gemini's implicit JSON Schema key-order preservation and explicit `propertyOrdering`.
- **Streaming invariant:** Keep the root `CoachingAdvice` schema a single flat `type: "object"` (never wrap the root in `anyOf`) so `hasTopLevelObjectField(buf, "trainingPlan")` and `extractCoachMessageSoFar(buf)` in [schemas.ts](../../supabase/functions/ai-coach/schemas.ts#L896-L912) continue to work deterministically during SSE streaming.

---

### 2. Documented Schema Size, Nesting & Complexity Limits

Google does **not** publish fixed universal numeric quotas (such as a hard max property count or max nesting integer) in `ai.google.dev`. Instead, the API compiles `responseJsonSchema` into a constrained-decoding finite state machine (FSM) and enforces internal ceilings on **total states, branching paths, and nesting depth** ([Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output)):

- **Failure mode:** Exceeding compiler limits returns HTTP **`400 INVALID_ARGUMENT`** (commonly `"The specified schema produces a constraint that has too many states for serving"` or nesting-depth errors). In Gainz AI, [gemini.ts](../../supabase/functions/_shared/gemini.ts#L45-L47) classifies HTTP `400` as `NonRetryableModelError(400)` (fails immediately, no fallback).
- **Documented primary drivers of FSM state explosion** ([Structured Outputs Guide](https://ai.google.dev/gemini-api/docs/structured-output), [Vertex AI Controlled Generation Docs](https://cloud.google.com/vertex-ai/generative-ai/docs/multimodal/control-generated-output)):
  1. **Deep object/array nesting** (deep hierarchies or unbounded recursion).
  2. **High branching factors** (`anyOf` / `oneOf` unions, especially nested inside repeated arrays).
  3. **Array cardinality bounds** (`minItems` / `maxItems` on arrays of complex objects).
  4. **Extensive numeric bounds** (`minimum` / `maximum`) and complex string formats applied across many properties.
  5. **Large `enum` lists** (high risk above ~100 options) and overly verbose property/enum names.

#### Budget Assessment for v3 `CoachingAdvice` (`TrainingPlan` + `recommendedWorkout` + `deloadProposal`)

| Dimension | Current v2 (`planning` mode) | Planned v3 (Flat Design) | Risk Assessment |
| --- | --- | --- | --- |
| Max object nesting depth | 4 (`root` -> `trainingPlan` -> `sessions[]` -> `exercises[]` -> `secondaryMuscles[]`) | **4** (unchanged; `deloadProposal` sits at depth 1) | **Low** — no added depth |
| `PlannedExercise` properties | 17 properties (inline in 2 arrays) | ~19–21 flat properties (replacing string `targetReps`/`targetWeight` with typed scalar/enum fields) | **Low** — minor linear growth |
| `anyOf` / `oneOf` branches | 0 | **0** (flat discriminator `enum`s instead of unions) | **Low** — avoids exponential branching |
| Enums | 5 small enums (12, 8, 6, 4, 3 values) | ~7–8 small enums (all <= 12 values) | **Low** — far below ~100-value danger zone |
| `minItems`/`maxItems`, `minimum`/`maximum` | 0 (enforced in Zod) | **0** (continue enforcing in Zod) | **Low** — avoids state-space inflation |
| `deloadProposal` addition | `startDeload: boolean` (depth 1) | Flat object at depth 1 (~3–5 scalar/enum fields) | **Low** — negligible FSM impact |

*Optional schema hygiene:* Because `responseJsonSchema` supports `$defs`/`$ref`, deduplicating the shared `Exercise` schema definition via `$defs` shrinks JSON request payload bytes (helpful if `exerciseProps` descriptions grow), though `$ref` still expands in the FSM compiler and is not a substitute for keeping the structure flat.

---

### 3. `classify` Action Impact (`classify.ts`)

Evaluating the proposed expansion of `createExerciseCleanupJsonSchema()` to emit `equipmentType` (`enum`, 6 values), `movementPattern` (`enum`, 8 values), and dumbbell load distribution (e.g., 2–3 value `enum` or `boolean`) per classified exercise:

1. **Gemini Schema / FSM Complexity: Negligible (Safe).**
   - Current schema ([schemas.ts:914-957](../../supabase/functions/ai-coach/schemas.ts#L914-L957)): depth 2 (`classifications[]` -> item -> `secondaryMuscles[]`), 4 properties per item, 1 enum (`muscleGroupsList`, 12 canonical values), zero `anyOf`/`minItems`/`maxItems`/`minimum`/`maximum`.
   - Expanded schema: still depth 2, 7 flat properties per item, 3–4 tiny enums (12, 8, 6, 2–3 values).
   - **Batch size independence:** Because Gemini compiles the schema definition once into an FSM (and `classifications` has no `minItems`/`maxItems`), passing 10 vs. 100 unknown exercise names does **not** increase FSM states.

2. **Output Token Budget Risk Identified (Operational Constraint, Not a Schema Limit):**
   - `classifyActionRequestDtoSchema` ([schemas.ts:390-394](../../supabase/functions/ai-coach/schemas.ts#L390-L394)) permits up to **`100` exercise names** in one request, while `executeClassifyAction` ([classify.ts:59](../../supabase/functions/ai-coach/classify.ts#L59)) sets **`maxOutputTokens: 4096`** (`CLASSIFICATION_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"]`, `thinkingConfig: { level: "minimal", includeThoughts: false }`).
   - Adding 3 fields per item increases emitted JSON from ~50–65 tokens/exercise to roughly **~75–100 tokens/exercise**.
   - A batch of 60–100 unknown exercises would require ~4,500–10,000 output tokens, exceeding `maxOutputTokens: 4096` and failing with `finishReason: "MAX_TOKENS"` -> `RetryableModelError("finish-MAX_TOKENS")` ([gemini.ts:357](../../supabase/functions/_shared/gemini.ts#L357)).
   - **Recommendation:** Account for this in the v3 `classify` / token-budget spec by either chunking `classifyExercises` batches to **<= 25–30 exercises per request** or increasing `maxOutputTokens` to `8192` (and verifying `30_000ms` timeout headroom on `gemini-3.5-flash-lite`).

---

## Summary of Design Guardrails for v3 Schema Decisions

1. **Use flat discriminator `enum` + optional sibling fields** (no `anyOf`/`oneOf`, no `const`) for structured load prescriptions and target metrics inside `PlannedExercise`.
2. **Use `type: "integer"` / `type: "number"`** (never string `pattern`) for rep ranges, durations, distances, and weights; keep range bounds in `description` + strict Zod ACL validation (`parseCoachingAdviceResponse`) rather than sprinkling `minimum`/`maximum` across every field.
3. **Match `properties` key insertion order to `propertyOrdering`** in `createCoachingAdviceJsonSchema()` and keep the root `CoachingAdvice` schema a single flat `object`.
4. **Never add `minItems`/`maxItems`** to `sessions`, `exercises`, `secondaryMuscles`, or `classifications` in `responseJsonSchema`; validate array cardinality strictly in Zod.
5. **Size `classify` batching or `maxOutputTokens`** to avoid `MAX_TOKENS` truncation when adding 3 fields per classified exercise.

---

## Primary Sources

- **Google AI for Developers — Structured Outputs (Gemini API):** [https://ai.google.dev/gemini-api/docs/structured-output](https://ai.google.dev/gemini-api/docs/structured-output)
- **Google AI for Developers — Gemini API REST Reference (`GenerationConfig`, `responseJsonSchema`, `responseSchema`):** [https://ai.google.dev/api/generate-content](https://ai.google.dev/api/generate-content)
- **Google AI for Developers — Schema Object Specification (`Schema` proto fields):** [https://ai.google.dev/api/caching](https://ai.google.dev/api/caching)
- **Google Developers Blog (Nov 5, 2025) — *Improving Structured Outputs in the Gemini API*:** [https://blog.google/technology/developers/gemini-api-structured-outputs/](https://blog.google/technology/developers/gemini-api-structured-outputs/)
- **Google Cloud Vertex AI — Control Generated Output:** [https://cloud.google.com/vertex-ai/generative-ai/docs/multimodal/control-generated-output](https://cloud.google.com/vertex-ai/generative-ai/docs/multimodal/control-generated-output)
- **Repository primary files inspected:** [supabase/functions/_shared/gemini.ts](../../supabase/functions/_shared/gemini.ts), [supabase/functions/ai-coach/schemas.ts](../../supabase/functions/ai-coach/schemas.ts), [supabase/functions/ai-coach/classify.ts](../../supabase/functions/ai-coach/classify.ts), [supabase/functions/_shared/planMath.ts](../../supabase/functions/_shared/planMath.ts), [supabase/functions/ai-coach/index.ts](../../supabase/functions/ai-coach/index.ts), [src/modules/aiCoach/infrastructure/classifyExercises.ts](../../src/modules/aiCoach/infrastructure/classifyExercises.ts).
