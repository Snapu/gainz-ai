<script setup lang="ts">
import { ArrowLeft, Check } from "@lucide/vue";
import { useStepper } from "@vueuse/core";
import { storeToRefs } from "pinia";
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useUserProgressStore } from "@/modules/platform/presentation";
import type { FitnessGoal, FitnessLevel, WorkoutLocation } from "@/modules/profile/presentation";
import {
  EquipmentSelector,
  useUserProfileStore,
  WIZARD_STEPS,
} from "@/modules/profile/presentation";
import {
  type AvatarGender,
  AvatarGenderSchema,
  type AvatarStartBuild,
  AvatarStartBuildSchema,
  canActivateLegsMaintainPreset,
  DEFAULT_AVATAR_PREFERENCE,
  isLegsMaintainPresetActive,
  isRookieAvatarTier,
  MAX_FOCUS_MUSCLES,
  MAX_MAINTAIN_MUSCLES,
  MUSCLE_GROUPS_ORDERED,
  type NonDefaultMusclePriority,
  resolveRankAvatarPath,
  splitMusclePriorities,
  toggleLegsMaintainPreset,
  toggleMusclePriority,
} from "@/modules/sharedKernel/presentation";
import AppHeader from "@/shared/presentation/components/AppHeader.vue";
import { uiFieldClass } from "@/shared/presentation/components/ui/styles";
import UiBadge from "@/shared/presentation/components/ui/UiBadge.vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiNumberField from "@/shared/presentation/components/ui/UiNumberField.vue";
import UiTextarea from "@/shared/presentation/components/ui/UiTextarea.vue";
import UiToggleGroup from "@/shared/presentation/components/ui/UiToggleGroup.vue";
import UiToggleGroupItem from "@/shared/presentation/components/ui/UiToggleGroupItem.vue";
import { t } from "@/shared/presentation/i18n";
import { renderMarkdown } from "@/shared/presentation/lib/markdown";
import { cn } from "@/shared/presentation/lib/utils";

const router = useRouter();
const route = useRoute();
const profileStore = useUserProfileStore();
const userProgressStore = useUserProgressStore();
const { userProfile } = storeToRefs(profileStore);

const AVATAR_GENDERS = AvatarGenderSchema.options;
const AVATAR_START_BUILDS = AvatarStartBuildSchema.options;
const BASE_URL = import.meta.env.BASE_URL;

const selectedAvatarGender = computed<AvatarGender>({
  get: () => userProfile.value.avatarGender ?? DEFAULT_AVATAR_PREFERENCE.gender,
  set: (val) => {
    if (!val) return;
    userProfile.value.avatarGender = val;
  },
});

const selectedAvatarStartBuild = computed<AvatarStartBuild>({
  get: () => userProfile.value.avatarStartBuild ?? DEFAULT_AVATAR_PREFERENCE.startBuild,
  set: (val) => {
    if (!val) return;
    userProfile.value.avatarStartBuild = val;
  },
});

const isEditMode = computed(() => route.query.mode === "edit");
const isPrioritiesStep = computed(() => route.params.step === "priorities");
const showEditHeader = computed(() => isEditMode.value || isPrioritiesStep.value);

const priorityCounts = computed(() => splitMusclePriorities(userProfile.value.musclePriorities));
const focusCount = computed(() => priorityCounts.value.focus.length);
const maintainCount = computed(() => priorityCounts.value.maintain.length);
const isLegsPresetActive = computed(() =>
  isLegsMaintainPresetActive(userProfile.value.musclePriorities),
);
const canToggleLegsPreset = computed(() =>
  canActivateLegsMaintainPreset(userProfile.value.musclePriorities),
);

function createPriorityGroupModel(target: NonDefaultMusclePriority) {
  return computed<string[]>({
    get: () => [...priorityCounts.value[target]],
    set: (nextValues) => {
      const current = new Set<string>(priorityCounts.value[target]);
      const next = new Set(nextValues);
      for (const muscle of MUSCLE_GROUPS_ORDERED) {
        if (current.has(muscle) !== next.has(muscle)) {
          userProfile.value.musclePriorities = toggleMusclePriority(
            userProfile.value.musclePriorities,
            muscle,
            target,
          );
        }
      }
    },
  });
}

const focusMusclesModel = createPriorityGroupModel("focus");
const maintainMusclesModel = createPriorityGroupModel("maintain");

function handleToggleLegsMaintainPreset(): void {
  userProfile.value.musclePriorities = toggleLegsMaintainPreset(userProfile.value.musclePriorities);
}

const isPastRookie = computed<boolean>(
  () => !isRookieAvatarTier(userProgressStore.userProgress.level),
);
const isAvatarBuildLocked = computed<boolean>(() => isEditMode.value && isPastRookie.value);

function getRookiePreviewSrc(build: AvatarStartBuild): string {
  return resolveRankAvatarPath(
    "foundation",
    { gender: selectedAvatarGender.value, startBuild: build },
    BASE_URL,
  );
}

const fitnessGoalOptions: FitnessGoal[] = [
  "build_muscle",
  "lose_fat",
  "improve_endurance",
  "increase_mobility",
  "general_fitness",
];

const fitnessLevelOptions: FitnessLevel[] = ["beginner", "intermediate", "advanced"];

const workoutDaysPerWeekLabels: [string, number][] = [
  ["2", 2],
  ["3", 3],
  ["4", 4],
  ["5+", 5],
];

const workoutLocationOptions: WorkoutLocation[] = ["gym", "home", "both"];

const workoutDaysString = computed<string | undefined>({
  get: () =>
    userProfile.value.workoutDaysPerWeek ? String(userProfile.value.workoutDaysPerWeek) : "",
  set: (val: string | undefined) => {
    userProfile.value.workoutDaysPerWeek = !val ? undefined : Number(val);
  },
});

const workoutDurationValues = [30, 45, 60, 90] as const;

const workoutDurationString = computed<string | undefined>({
  get: () =>
    userProfile.value.workoutDurationMinutes
      ? String(userProfile.value.workoutDurationMinutes)
      : "",
  set: (val: string | undefined) => {
    userProfile.value.workoutDurationMinutes = !val ? undefined : Number(val);
  },
});

const stepper = useStepper(
  WIZARD_STEPS.reduce(
    (acc, step) => {
      acc[step.id] = { id: step.id };
      return acc;
    },
    {} as Record<string, { id: (typeof WIZARD_STEPS)[number]["id"] }>,
  ),
);

const isEditingExtra = ref(false);
const extraTextareaWrapperRef = ref<HTMLDivElement | null>(null);
const extraTextareaRef = ref<InstanceType<typeof UiTextarea> | null>(null);

const renderedExtraMarkdown = computed<string>(() =>
  renderMarkdown(userProfile.value.freeUserInput ?? ""),
);

const showExtraPreview = computed<boolean>(
  () => !isEditingExtra.value && Boolean(renderedExtraMarkdown.value.trim()),
);

function startEditingExtra(event?: MouseEvent): void {
  if (event && window.getSelection()?.toString()) return;
  isEditingExtra.value = true;
  extraTextareaWrapperRef.value?.removeAttribute("aria-hidden");
  extraTextareaRef.value?.textarea?.focus();
}

function normalizeEmptyExtraInput(): void {
  if (!userProfile.value.freeUserInput?.trim()) {
    userProfile.value.freeUserInput = undefined;
  }
}

function handleExtraBlur(event?: FocusEvent): void {
  if (
    event?.relatedTarget instanceof HTMLElement &&
    event.relatedTarget.dataset.extraAction === "done"
  ) {
    return;
  }
  normalizeEmptyExtraInput();
  isEditingExtra.value = false;
}

function handleDoneBlur(event: FocusEvent): void {
  if (event.relatedTarget === extraTextareaRef.value?.textarea) {
    return;
  }
  handleExtraBlur();
}

function finishEditingExtra(): void {
  normalizeEmptyExtraInput();
  isEditingExtra.value = false;
  extraTextareaRef.value?.textarea?.blur();
}

// SYNC: URL -> Stepper (Initial & Changes)
watch(
  () => route.params.step,
  (newStep) => {
    normalizeEmptyExtraInput();
    isEditingExtra.value = false;
    if (newStep && WIZARD_STEPS.some((s) => s.id === newStep)) {
      stepper.goTo(newStep as string);
    }
  },
  { immediate: true },
);

// SYNC: Stepper -> URL
watch(stepper.index, (newIndex) => {
  normalizeEmptyExtraInput();
  isEditingExtra.value = false;
  const newStep = WIZARD_STEPS[newIndex];
  if (newStep && newStep.id !== route.params.step) {
    router.replace({
      params: { step: newStep.id },
      query: route.query,
    });
  }
});

const stepsArray = computed(() => Object.keys(stepper.steps.value));
const totalSteps = computed(() => stepsArray.value.length);
const currentStepIndex = stepper.index;

function handleNext() {
  normalizeEmptyExtraInput();
  if (stepper.isLast.value) {
    // If we're on the last step, mark as complete and route to logs
    profileStore.hasCompletedSetup = true;
    router.push("/app/home");
  } else {
    stepper.goToNext();
  }
}

const currentStepTitle = computed(() => {
  if (isPrioritiesStep.value) return t("wizard.steps.priorities.title");
  const stepId = stepper.current.value?.id;
  return stepId ? t(`wizard.steps.${stepId}.title`) : t("wizard.editProfile");
});

function handleBack() {
  if (stepper.isFirst.value) {
    // Cannot go back further from step 1 in the wizard
  } else {
    stepper.goToPrevious();
  }
}

function skipWizard() {
  normalizeEmptyExtraInput();
  profileStore.hasCompletedSetup = true;
  router.push("/app/home");
}
</script>

<template>
  <div class="h-full bg-background flex flex-col pt-safe overflow-hidden">
    <!-- Header -->
    <AppHeader
      v-if="showEditHeader"
      show-back
      :title="currentStepTitle"
      class="shrink-0"
      @back="router.back()"
    />
    <AppHeader v-else class="shrink-0 border-b-0">
      <!-- Left: Back Button -->
      <UiButton
        v-if="!stepper.isFirst.value"
        variant="ghost"
        size="icon"
        class="-ml-1 shrink-0"
        :aria-label="t('common.back')"
        @click="handleBack"
      >
        <ArrowLeft class="w-5 h-5" />
      </UiButton>
      <div v-else class="w-9 h-9 shrink-0"></div>

      <!-- Center: Progress -->
      <div class="flex gap-2 items-center mx-auto flex-1 justify-center max-w-[200px]">
        <div
          v-for="idx in totalSteps"
          :key="idx"
          class="h-1.5 flex-1 rounded-full transition-all duration-300"
          :class="[
            idx - 1 <= currentStepIndex
              ? 'bg-primary shadow-[0_0_8px_rgba(204,255,0,0.5)]'
              : 'bg-white/10',
          ]"
        ></div>
      </div>

      <!-- Right: Skip -->
      <template #actions>
        <UiButton
          variant="ghost"
          class="text-primary font-semibold tracking-wide"
          @click="skipWizard"
        >
          {{ t("common.skip") }}
        </UiButton>
      </template>
    </AppHeader>

    <!-- Content Area -->
    <main class="flex-1 overflow-y-auto overscroll-y-contain px-6 pb-32 flex flex-col mt-4">
      <div class="flex-1 min-w-0 w-full animate-in fade-in slide-in-from-right-4 duration-300" :key="isPrioritiesStep ? 'priorities' : currentStepIndex">
        <!-- Muscle Priorities (Edit-Only) -->
        <template v-if="isPrioritiesStep">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.priorities.heading") }}</h2>
          <p class="text-muted-foreground mb-6 text-base font-medium">{{ t("wizard.steps.priorities.subtitle") }}</p>

          <div class="flex flex-col gap-6">
            <!-- Focus Section -->
            <section class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-sm font-bold text-foreground">
                  {{ t("wizard.steps.priorities.focusHeading") }}
                </h3>
                <UiBadge variant="info" class="tabular-nums">
                  {{ focusCount }}/{{ MAX_FOCUS_MUSCLES }}
                </UiBadge>
              </div>
              <p class="text-xs font-medium text-muted-foreground">
                {{ t("wizard.steps.priorities.focusSubtitle") }}
              </p>
              <UiToggleGroup
                type="multiple"
                v-model="focusMusclesModel"
                class="flex-row flex-wrap gap-2"
                data-testid="priorities-focus-chips"
              >
                <UiToggleGroupItem
                  v-for="muscle in MUSCLE_GROUPS_ORDERED"
                  :key="`focus-${muscle}`"
                  :value="muscle"
                  size="sm"
                  :disabled="
                    focusCount >= MAX_FOCUS_MUSCLES &&
                    userProfile.musclePriorities?.[muscle] !== 'focus'
                  "
                  class="w-auto h-auto px-3 py-1.5 text-xs font-semibold justify-center border border-white/10 bg-white/5 text-foreground/85 hover:bg-white/10 hover:border-primary/40 data-[state=on]:bg-primary/10 data-[state=on]:border-primary/20 data-[state=on]:text-primary data-[state=on]:shadow-sm"
                >
                  {{ t(`muscles.${muscle}`) }}
                </UiToggleGroupItem>
              </UiToggleGroup>
            </section>

            <!-- Maintain Section -->
            <section class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <h3 class="text-sm font-bold text-foreground">
                  {{ t("wizard.steps.priorities.maintainHeading") }}
                </h3>
                <UiBadge variant="surface" class="tabular-nums shrink-0">
                  {{ maintainCount }}/{{ MAX_MAINTAIN_MUSCLES }}
                </UiBadge>
              </div>
              <p class="text-xs font-medium text-muted-foreground">
                {{ t("wizard.steps.priorities.maintainSubtitle") }}
              </p>
              <div class="flex flex-wrap gap-2">
                <UiButton
                  type="button"
                  variant="chip"
                  size="xs"
                  data-testid="priorities-legs-preset"
                  :aria-pressed="isLegsPresetActive"
                  :disabled="!canToggleLegsPreset"
                  :class="
                    isLegsPresetActive
                      ? 'bg-orange-500/10 border-orange-500/20 text-orange-400 hover:bg-white/10'
                      : 'border-white/15 text-foreground'
                  "
                  @click="handleToggleLegsMaintainPreset"
                >
                  {{ t("wizard.steps.priorities.legsPreset") }}
                </UiButton>
              </div>
              <UiToggleGroup
                type="multiple"
                v-model="maintainMusclesModel"
                class="flex-row flex-wrap gap-2"
                data-testid="priorities-maintain-chips"
              >
                <UiToggleGroupItem
                  v-for="muscle in MUSCLE_GROUPS_ORDERED"
                  :key="`maintain-${muscle}`"
                  :value="muscle"
                  size="sm"
                  :disabled="
                    maintainCount >= MAX_MAINTAIN_MUSCLES &&
                    userProfile.musclePriorities?.[muscle] !== 'maintain'
                  "
                  class="w-auto h-auto px-3 py-1.5 text-xs font-semibold justify-center border border-white/10 bg-white/5 text-foreground/85 hover:bg-white/10 hover:border-orange-500/40 data-[state=on]:bg-orange-500/10 data-[state=on]:border-orange-500/20 data-[state=on]:text-orange-400 data-[state=on]:shadow-sm"
                >
                  {{ t(`muscles.${muscle}`) }}
                </UiToggleGroupItem>
              </UiToggleGroup>
            </section>

            <p class="text-xs font-medium text-muted-foreground leading-relaxed">
              {{ t("wizard.steps.priorities.nextPlanNote") }}
            </p>
          </div>
        </template>

        <!-- Goal -->
        <template v-else-if="stepper.isCurrent('goal')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.goal.heading") }}</h2>
          <p class="text-muted-foreground mb-10 text-lg">{{ t("wizard.steps.goal.subtitle") }}</p>
          <UiToggleGroup type="multiple" v-model="userProfile.fitnessGoal">
            <UiToggleGroupItem v-for="goal in fitnessGoalOptions" :key="goal" :value="goal">
              {{ t(`wizard.fitnessGoal.${goal}`) }}
            </UiToggleGroupItem>
          </UiToggleGroup>
        </template>

        <!-- Level -->
        <template v-else-if="stepper.isCurrent('level')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.level.heading") }}</h2>
          <p class="text-muted-foreground mb-10 text-lg">{{ t("wizard.steps.level.subtitle") }}</p>
          <UiToggleGroup type="single" v-model="userProfile.fitnessLevel">
            <UiToggleGroupItem v-for="level in fitnessLevelOptions" :key="level" :value="level">
              {{ t(`wizard.fitnessLevel.${level}`) }}
            </UiToggleGroupItem>
          </UiToggleGroup>
        </template>

        <!-- Days -->
        <template v-else-if="stepper.isCurrent('days')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.days.heading") }}</h2>
          <p class="text-muted-foreground mb-10 text-lg">{{ t("wizard.steps.days.subtitle") }}</p>
          <UiToggleGroup type="single" v-model="workoutDaysString" class="grid grid-cols-2">
            <UiToggleGroupItem v-for="[label, value] in workoutDaysPerWeekLabels" :key="value" :value="String(value)" class="justify-center h-20 text-xl font-bold">
              {{ label }}
            </UiToggleGroupItem>
          </UiToggleGroup>
        </template>

        <!-- Duration -->
        <template v-else-if="stepper.isCurrent('duration')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.duration.heading") }}</h2>
          <p class="text-muted-foreground mb-10 text-lg">{{ t("wizard.steps.duration.subtitle") }}</p>
          <UiToggleGroup type="single" v-model="workoutDurationString" class="grid grid-cols-2">
            <UiToggleGroupItem v-for="mins in workoutDurationValues" :key="mins" :value="String(mins)" class="justify-center h-20 text-xl font-bold">
              {{ t("wizard.durationOption", { minutes: mins }) }}
            </UiToggleGroupItem>
          </UiToggleGroup>
        </template>

        <!-- Location -->
        <template v-else-if="stepper.isCurrent('location')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.location.heading") }}</h2>
          <p class="text-muted-foreground mb-10 text-lg">{{ t("wizard.steps.location.subtitle") }}</p>
          <UiToggleGroup type="single" v-model="userProfile.workoutLocation">
            <UiToggleGroupItem v-for="loc in workoutLocationOptions" :key="loc" :value="loc">
              {{ t(`wizard.workoutLocation.${loc}`) }}
            </UiToggleGroupItem>
          </UiToggleGroup>
        </template>

        <!-- Equipment -->
        <template v-else-if="stepper.isCurrent('equipment')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.equipment.heading") }}</h2>
          <p class="text-muted-foreground mb-10 text-lg">{{ t("wizard.steps.equipment.subtitle") }}</p>
          <EquipmentSelector v-model="userProfile.equipmentAccess" />
        </template>

        <!-- Body Stats -->
        <template v-else-if="stepper.isCurrent('stats')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.stats.heading") }}</h2>
          <p class="text-muted-foreground mb-10 text-lg">{{ t("wizard.steps.stats.subtitle") }}</p>
          <div class="space-y-6">
            <UiNumberField v-model="userProfile.age" :label="t('wizard.steps.stats.age')" :min="10" :max="120" />
            <UiNumberField v-model="userProfile.heightCm" :label="t('wizard.steps.stats.heightCm')" :min="50" :max="300" />
            <UiNumberField v-model="userProfile.weightKg" :label="t('wizard.steps.stats.weightKg')" :min="20" :max="300" :step="0.5" />
          </div>
        </template>

        <!-- Avatar -->
        <template v-else-if="stepper.isCurrent('avatar')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.avatar.heading") }}</h2>
          <p class="text-muted-foreground mb-4 text-lg">{{ t("wizard.steps.avatar.subtitle") }}</p>

          <UiToggleGroup type="single" v-model="selectedAvatarGender" class="grid grid-cols-2 mb-4">
            <UiToggleGroupItem
              v-for="gender in AVATAR_GENDERS"
              :key="gender"
              :value="gender"
              class="justify-center"
            >
              {{ t(`wizard.avatarGender.${gender}`) }}
            </UiToggleGroupItem>
          </UiToggleGroup>

          <UiToggleGroup
            type="single"
            v-model="selectedAvatarStartBuild"
            class="grid grid-cols-3 gap-3"
          >
            <UiToggleGroupItem
              v-for="build in AVATAR_START_BUILDS"
              :key="build"
              :value="build"
              :disabled="isAvatarBuildLocked"
              :aria-label="t(`wizard.avatarBuild.${build}`)"
              class="relative aspect-[3/4] w-full overflow-hidden p-0 border-2 bg-card border-white/10 hover:bg-white/5 hover:border-white/10 focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[state=on]:bg-card data-[state=on]:border-primary data-[state=on]:shadow-sm"
            >
              <img
                :src="getRookiePreviewSrc(build)"
                alt=""
                decoding="async"
                class="w-full h-full object-cover object-top"
              />
              <span
                v-if="selectedAvatarStartBuild === build"
                aria-hidden="true"
                class="absolute top-2 right-2 w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm"
              >
                <Check class="w-3 h-3" />
              </span>
            </UiToggleGroupItem>
          </UiToggleGroup>

          <p
            v-if="isAvatarBuildLocked"
            class="text-xs font-medium text-muted-foreground mt-4 leading-relaxed"
          >
            {{ t("wizard.steps.avatar.mergedEditNote") }}
          </p>
        </template>

        <!-- Free Input -->
        <template v-else-if="stepper.isCurrent('extra')">
          <h2 class="text-3xl font-bold mb-2 tracking-tight">{{ t("wizard.steps.extra.heading") }}</h2>
          <p class="text-muted-foreground mb-4 text-lg">{{ t("wizard.steps.extra.subtitle") }}</p>
          <div class="flex items-center justify-end mb-2 h-8">
            <UiButton
              v-if="showExtraPreview"
              key="extra-edit"
              variant="ghost"
              size="xs"
              class="text-muted-foreground"
              @click="startEditingExtra()"
            >
              {{ t("wizard.steps.extra.editAction") }}
            </UiButton>
            <UiButton
              v-else-if="isEditingExtra"
              key="extra-done"
              data-extra-action="done"
              variant="ghost"
              size="xs"
              class="text-primary"
              @mousedown.prevent
              @blur="handleDoneBlur"
              @click="finishEditingExtra"
            >
              {{ t("wizard.steps.extra.doneAction") }}
            </UiButton>
          </div>
          <div class="relative">
            <div
              v-if="showExtraPreview"
              role="region"
              :aria-label="t('wizard.steps.extra.previewAria')"
              :class="cn(uiFieldClass, 'markdown-content block min-h-[160px] cursor-text text-foreground break-words')"
              @click="startEditingExtra($event)"
              v-html="renderedExtraMarkdown"
            />
            <div
              ref="extraTextareaWrapperRef"
              :aria-hidden="showExtraPreview ? 'true' : undefined"
              :class="
                showExtraPreview
                  ? 'absolute inset-0 overflow-hidden opacity-0 pointer-events-none'
                  : 'relative'
              "
            >
              <UiTextarea
                ref="extraTextareaRef"
                v-model="userProfile.freeUserInput"
                auto-resize
                :tabindex="showExtraPreview ? -1 : undefined"
                :placeholder="t('wizard.steps.extra.placeholder')"
                class="min-h-[160px] overflow-hidden"
                @focus="isEditingExtra = true"
                @blur="handleExtraBlur"
              />
            </div>
          </div>
          <p class="text-xs font-medium text-muted-foreground mt-3 leading-relaxed">
            {{ t("wizard.steps.extra.healthPrivacyNote") }}
          </p>
        </template>

      </div>
    </main>

    <!-- Bottom Action -->
    <div v-if="!showEditHeader" class="fixed bottom-0 left-0 right-0 p-6 bg-gradient-to-t from-background via-background to-transparent pb-safe">
      <UiButton
        class="w-full h-16 rounded-xl text-lg font-bold tracking-wide transition-all data-[state=save]:bg-white data-[state=save]:text-black"
        :data-state="stepper.isLast.value ? 'save' : 'next'"
        @click="handleNext"
      >
        <span v-if="!stepper.isLast.value">{{ t("common.continue") }}</span>
        <div v-else class="flex items-center gap-2">
          {{ t("wizard.finishSetup") }} <Check class="w-5 h-5" />
        </div>
      </UiButton>
    </div>
  </div>
</template>
