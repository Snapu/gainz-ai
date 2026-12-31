<script setup lang="ts">
import { computed } from "vue";
import { collectValidSupersetIds } from "@/modules/aiCoach/domain";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import { t } from "@/shared/presentation/i18n";
import {
  type DisplayExercise,
  formatExerciseLoad,
  formatExercisePrescription,
} from "../helpers/aiCoachPageHelpers";

interface WorkoutExerciseListItem extends DisplayExercise {
  restSeconds?: number;
}

const props = defineProps<{
  exercises: WorkoutExerciseListItem[];
  showRest?: boolean;
}>();

type ExerciseBlock =
  | { kind: "superset"; supersetId: string; key: string; items: WorkoutExerciseListItem[] }
  | { kind: "single"; key: string; items: [WorkoutExerciseListItem] };

const exerciseBlocks = computed<ExerciseBlock[]>(() => {
  const validIds = collectValidSupersetIds(props.exercises);
  const blocks: ExerciseBlock[] = [];
  for (let i = 0; i < props.exercises.length; i++) {
    const ex = props.exercises[i];
    if (!ex) continue;
    const normalizedId = ex.supersetId?.trim().toUpperCase();
    const ssId = normalizedId && validIds.has(normalizedId) ? normalizedId : undefined;
    if (ssId) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "superset" && prev.supersetId === ssId) {
        prev.items.push(ex);
      } else {
        blocks.push({ kind: "superset", supersetId: ssId, key: `ss-${ssId}-${i}`, items: [ex] });
      }
    } else {
      blocks.push({ kind: "single", key: `ex-${ex.exerciseName}-${i}`, items: [ex] });
    }
  }
  return blocks;
});

function formatSupersetLabel(supersetId: string): string {
  const normalized = supersetId.trim();
  if (/^[A-Za-z0-9]{1,2}$/.test(normalized)) {
    return t("coach.card.supersetGroup", { id: normalized.toUpperCase() });
  }
  return t("coach.card.superset");
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <div
      v-for="block in exerciseBlocks"
      :key="block.key"
      :data-testid="block.kind === 'superset' ? 'superset-group' : undefined"
      :data-superset-id="block.kind === 'superset' ? block.supersetId : undefined"
      :class="
        block.kind === 'superset'
          ? 'relative rounded-xl bg-white/5 border border-white/5 pl-3.5 pr-3 py-1 my-0.5 flex flex-col divide-y divide-white/5'
          : 'px-1 border-b border-white/5 last:border-b-0'
      "
    >
      <div
        v-if="block.kind === 'superset'"
        aria-hidden="true"
        class="absolute left-1 top-2.5 bottom-2.5 w-[2px] rounded-full bg-primary/50"
      />

      <div
        v-for="(ex, memberIdx) in block.items"
        :key="`${ex.exerciseName}-${memberIdx}`"
        class="flex items-center justify-between gap-2 py-2 min-w-0"
      >
        <div class="flex items-center gap-2 min-w-0 flex-1 pr-2">
          <span class="text-sm font-semibold text-foreground/90 truncate">
            {{ ex.exerciseName }}
          </span>
          <UiBadge
            v-if="block.kind === 'superset' && memberIdx === 0"
            variant="info"
            data-testid="superset-group-badge"
            class="px-1.5 py-0 uppercase tracking-wider shrink-0"
          >
            {{ formatSupersetLabel(block.supersetId) }}
          </UiBadge>
        </div>

        <div class="flex items-center gap-2 shrink-0 tabular-nums text-xs ml-2">
          <span class="font-bold text-foreground/85">
            {{ formatExercisePrescription(ex) }}
          </span>
          <span v-if="formatExerciseLoad(ex)" class="font-bold text-primary">
            {{ formatExerciseLoad(ex)?.full }}
          </span>
          <span v-if="showRest && ex.restSeconds" class="font-semibold text-muted-foreground/60">
            · {{ ex.restSeconds }} {{ t("common.s") }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
