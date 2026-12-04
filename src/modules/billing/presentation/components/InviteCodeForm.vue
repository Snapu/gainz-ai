<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import UiButton from "@/shared/presentation/components/ui/UiButton.vue";
import UiInput from "@/shared/presentation/components/ui/UiInput.vue";
import { useToast } from "@/shared/presentation/composables/useToast";
import { t } from "@/shared/presentation/i18n";
import { BETA_EVAL_CONSENT_VERSION, normalizeInviteCode } from "../../domain";
import { resolveInviteErrorMessage } from "../inviteErrorMessage";
import { useBillingStore } from "../stores/billingStore";

const emit = defineEmits<{
  redeemed: [];
}>();

const billingStore = useBillingStore();
const { toast } = useToast();

const rawCode = ref("");
const hasBetaEvalConsent = ref(false);
const errorMessage = ref("");
const consentCheckboxId = useId();
const consentDetailId = `${consentCheckboxId}-detail`;
const normalizedCode = computed(() => normalizeInviteCode(rawCode.value));
const canSubmit = computed(
  () =>
    Boolean(normalizedCode.value) && hasBetaEvalConsent.value && !billingStore.isRedeemingInvite,
);

watch(
  () => billingStore.pendingInviteCode,
  (pending) => {
    if (pending && !rawCode.value.trim()) {
      rawCode.value = pending;
    }
  },
  { immediate: true },
);

async function handleSubmit(): Promise<void> {
  if (!normalizedCode.value || billingStore.isRedeemingInvite) return;
  if (!hasBetaEvalConsent.value) {
    errorMessage.value = resolveInviteErrorMessage("beta-consent-required");
    return;
  }
  errorMessage.value = "";
  const result = await billingStore.redeemInvite(normalizedCode.value, BETA_EVAL_CONSENT_VERSION);
  if (result.isOk()) {
    rawCode.value = "";
    hasBetaEvalConsent.value = false;
    toast({
      variant: "default",
      title: t("billing.inviteRedeemSuccessTitle"),
      description: t("billing.inviteRedeemSuccessDesc"),
    });
    emit("redeemed");
    return;
  }
  errorMessage.value = resolveInviteErrorMessage(result.error);
}
</script>

<template>
  <form class="flex flex-col gap-3" @submit.prevent="void handleSubmit()">
    <div class="flex flex-col sm:flex-row items-stretch sm:items-start gap-2">
      <UiInput
        v-model="rawCode"
        type="text"
        maxlength="64"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        :disabled="billingStore.isRedeemingInvite"
        :placeholder="t('billing.invitePlaceholder')"
        :aria-label="t('billing.invitePlaceholder')"
        :aria-invalid="Boolean(errorMessage)"
        :error="errorMessage || undefined"
        class="h-10 uppercase tracking-wide text-sm"
        @input="errorMessage = ''"
      />
      <UiButton
        type="submit"
        variant="secondary"
        size="sm"
        :disabled="!canSubmit"
        class="h-10 shrink-0 disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed"
      >
        {{ billingStore.isRedeemingInvite ? t("billing.inviteRedeemingButton") : t("billing.inviteRedeemButton") }}
      </UiButton>
    </div>

    <div class="bg-white/5 border border-white/10 rounded-xl p-3 flex items-start gap-3">
      <input
        :id="consentCheckboxId"
        v-model="hasBetaEvalConsent"
        type="checkbox"
        :disabled="billingStore.isRedeemingInvite"
        :aria-describedby="consentDetailId"
        class="mt-0.5 h-5 w-5 shrink-0 accent-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed"
        @change="errorMessage = ''"
      />
      <div class="space-y-2 text-xs font-medium text-foreground/85 leading-relaxed">
        <label :for="consentCheckboxId" class="block cursor-pointer">
          {{ t("billing.inviteBetaConsentStart") }}<RouterLink
            to="/privacy"
            class="text-primary font-semibold hover:underline rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            @click.stop
            >{{ t("billing.inviteBetaConsentPrivacyLink") }}</RouterLink
          >{{ t("billing.inviteBetaConsentEnd") }}
        </label>
        <p :id="consentDetailId" class="text-muted-foreground leading-relaxed">
          {{ t("billing.inviteBetaConsentDetail") }}
        </p>
      </div>
    </div>
  </form>
</template>
