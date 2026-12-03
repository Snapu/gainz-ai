<script setup lang="ts">
import UiBottomSheet from "@/shared/presentation/components/ui/UiBottomSheet.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import { t } from "@/shared/presentation/i18n";

defineProps<{
  open: boolean;
  canCompleteEarly: boolean;
  canExtend: boolean;
}>();

const emit = defineEmits<{
  (e: "update:open", val: boolean): void;
  (e: "completeEarly"): void;
  (e: "cancelDeload"): void;
  (e: "extend"): void;
}>();

function close() {
  emit("update:open", false);
}

function handleCompleteEarly() {
  emit("completeEarly");
  close();
}

function handleCancelDeload() {
  emit("cancelDeload");
  close();
}

function handleExtend() {
  emit("extend");
  close();
}
</script>

<template>
  <UiBottomSheet
    :open="open"
    :title="t('deload.endSheetTitle')"
    :subtitle="canCompleteEarly ? t('deload.endSheetCompleteSubtitle') : t('deload.endSheetEarlySubtitle')"
    header-border
    @update:open="emit('update:open', $event)"
  >
    <div class="p-4 flex flex-col gap-3">
      <UiButton
        v-if="canCompleteEarly"
        variant="default"
        size="default"
        class="w-full rounded-xl active:scale-95"
        @click="handleCompleteEarly"
      >
        {{ t("deload.completeNow") }}
      </UiButton>

      <UiButton
        v-if="canExtend"
        variant="secondary"
        size="default"
        class="w-full rounded-xl active:scale-95"
        @click="handleExtend"
      >
        {{ t("deload.extend3Days") }}
      </UiButton>

      <UiButton
        variant="destructive"
        size="default"
        class="w-full rounded-xl active:scale-95"
        @click="handleCancelDeload"
      >
        {{ canCompleteEarly ? t("deload.discardDeload") : t("deload.cancelDeload") }}
      </UiButton>

      <UiButton
        variant="ghost"
        size="default"
        class="w-full rounded-xl active:scale-95"
        @click="close"
      >
        {{ t("deload.keepDeloading") }}
      </UiButton>
    </div>
  </UiBottomSheet>
</template>
