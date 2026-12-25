<script setup lang="ts">
import type { Component, HTMLAttributes } from "vue";
import UiCard from "@/shared/presentation/components/ui/UiCard.vue";
import { cn } from "@/shared/presentation/lib/utils";

const props = defineProps<{
  icon?: Component;
  title: string;
  description?: string;
  compact?: boolean;
  class?: HTMLAttributes["class"];
}>();
</script>

<template>
  <component
    :is="compact ? 'div' : UiCard"
    :class="
      cn(
        'flex flex-col items-center justify-center px-4 text-center',
        compact ? 'rounded-xl bg-white/5 border border-white/5 py-6' : 'py-10',
        props.class,
      )
    "
  >
    <div v-if="icon" class="mb-4 text-primary opacity-80">
      <component :is="icon" class="w-10 h-10" />
    </div>
    <p :class="compact ? 'text-xs font-medium text-muted-foreground' : 'font-bold text-base text-foreground/90'">
      {{ title }}
    </p>
    <p
      v-if="description"
      :class="
        compact
          ? 'text-xs font-medium mt-1 text-muted-foreground/70 max-w-[260px]'
          : 'text-sm mt-1.5 text-muted-foreground max-w-[260px]'
      "
    >
      {{ description }}
    </p>
    <div v-if="$slots.default" class="mt-5">
      <slot />
    </div>
  </component>
</template>
