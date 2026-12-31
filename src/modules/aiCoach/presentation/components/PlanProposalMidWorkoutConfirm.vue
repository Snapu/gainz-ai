<script setup lang="ts">
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import { t } from "@/shared/presentation/i18n";

withDefaults(
  defineProps<{
    testId?: string;
    confirmTestId?: string;
    title?: string;
    confirmLabel?: string;
  }>(),
  {
    testId: "plan-proposal-midworkout-confirm",
    confirmTestId: "plan-proposal-confirm-adopt-btn",
    title: undefined,
    confirmLabel: undefined,
  },
);

const emit = defineEmits<{
  confirm: [];
  cancel: [];
}>();
</script>

<template>
  <div
    :data-testid="testId"
    class="rounded-xl bg-orange-500/10 border border-orange-500/20 p-3 flex flex-col gap-2"
  >
    <p class="text-xs font-semibold text-orange-400">
      {{ title ?? t("coach.proposal.midWorkoutConfirmTitle") }}
    </p>
    <div class="flex items-center gap-2">
      <UiButton
        type="button"
        size="xs"
        :data-testid="confirmTestId"
        class="active:scale-95"
        @click="emit('confirm')"
      >
        {{ confirmLabel ?? t("coach.proposal.midWorkoutConfirmAction") }}
      </UiButton>
      <UiButton
        type="button"
        variant="ghost"
        size="xs"
        class="text-muted-foreground active:scale-95"
        @click="emit('cancel')"
      >
        {{ t("common.cancel") }}
      </UiButton>
    </div>
  </div>
</template>
