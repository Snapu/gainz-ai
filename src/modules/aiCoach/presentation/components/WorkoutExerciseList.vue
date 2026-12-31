<script setup lang="ts">
import { computed } from "vue";
import { collectValidSupersetIds } from "@/modules/aiCoach/domain";
import { t } from "@/shared/presentation/i18n";
import {
  type DisplayExercise,
  formatExerciseLoad,
  formatExercisePrescriptionParts,
} from "../helpers/aiCoachPageHelpers";

const { exercises } = defineProps<{
  exercises: DisplayExercise[];
}>();

interface FormattedExerciseRow {
  key: string;
  name: string;
  prescriptionCore: string;
  perSideSuffix: string | null;
  load: string | null;
}

type ExerciseBlock =
  | {
      kind: "superset";
      supersetId: string;
      label: string;
      key: string;
      items: FormattedExerciseRow[];
    }
  | { kind: "single"; key: string; items: [FormattedExerciseRow] };

function formatSupersetLabel(supersetId: string): string {
  const normalized = supersetId.trim();
  if (/^[A-Za-z0-9]{1,2}$/.test(normalized)) {
    return t("coach.card.supersetGroup", { id: normalized.toUpperCase() });
  }
  return t("coach.card.superset");
}

function toRow(ex: DisplayExercise, index: number): FormattedExerciseRow {
  const { core, perSideSuffix } = formatExercisePrescriptionParts(ex);
  return {
    key: `${ex.exerciseName}-${index}`,
    name: ex.exerciseName,
    prescriptionCore: core,
    perSideSuffix,
    load: formatExerciseLoad(ex)?.full ?? null,
  };
}

const exerciseBlocks = computed<ExerciseBlock[]>(() => {
  const validIds = collectValidSupersetIds(exercises);
  const blocks: ExerciseBlock[] = [];
  for (let i = 0; i < exercises.length; i++) {
    const ex = exercises[i];
    if (!ex) continue;
    const row = toRow(ex, i);
    const normalizedId = ex.supersetId?.trim().toUpperCase();
    const ssId = normalizedId && validIds.has(normalizedId) ? normalizedId : undefined;
    if (ssId) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "superset" && prev.supersetId === ssId) {
        prev.items.push(row);
      } else {
        blocks.push({
          kind: "superset",
          supersetId: ssId,
          label: formatSupersetLabel(ssId),
          key: `ss-${ssId}-${i}`,
          items: [row],
        });
      }
    } else {
      blocks.push({ kind: "single", key: `ex-${ex.exerciseName}-${i}`, items: [row] });
    }
  }
  return blocks;
});
</script>

<template>
  <div class="flex flex-col divide-y divide-white/5">
    <div
      v-for="block in exerciseBlocks"
      :key="block.key"
      :data-testid="block.kind === 'superset' ? 'superset-group' : undefined"
      :data-superset-id="block.kind === 'superset' ? block.supersetId : undefined"
      :class="block.kind === 'superset' ? 'py-2 first:pt-1 last:pb-0 flex flex-col gap-1' : ''"
    >
      <div
        v-if="block.kind === 'superset'"
        data-testid="superset-group-badge"
        class="text-micro text-primary/80"
      >
        {{ block.label }}
      </div>

      <div
        :class="
          block.kind === 'superset'
            ? 'relative pl-3 flex flex-col divide-y divide-white/5'
            : 'flex flex-col'
        "
      >
        <div
          v-if="block.kind === 'superset'"
          aria-hidden="true"
          class="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-primary/50"
        />

        <div
          v-for="row in block.items"
          :key="row.key"
          class="flex items-baseline justify-between gap-3 py-2.5 min-w-0"
          :class="block.kind === 'superset' ? 'first:pt-1 last:pb-1' : 'first:pt-1.5 last:pb-1'"
        >
          <span class="text-sm font-medium text-foreground/95 leading-snug break-words min-w-0">
            {{ row.name }}
          </span>
          <div class="flex items-baseline gap-2 shrink-0 tabular-nums text-xs">
            <span class="font-medium text-foreground/80">
              {{ row.prescriptionCore }}
              <span
                v-if="row.perSideSuffix"
                data-testid="exercise-per-side-suffix"
                class="text-muted-foreground"
              >
                {{ row.perSideSuffix }}
              </span>
            </span>
            <span v-if="row.load" class="font-semibold text-primary">
              {{ row.load }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
