import type { SubscriptionStatus } from "./entitlement.ts";
import { fetchWithTimeout } from "./http.ts";

const SUBSCRIPTIONS_RPC_TIMEOUT_MS = 5_000;

export interface UserSubscriptionSummary {
  user_id: string;
  provider: string;
  provider_subscription_id: string;
  provider_customer_id: string;
  price_id: string;
  status: SubscriptionStatus;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
  grace_ends_at: string | null;
  last_event_created: number;
}

export async function getUserSubscriptionSummary(
  supabaseUrl: string,
  serviceRoleKey: string,
  userId: string,
): Promise<{ ok: true; row: UserSubscriptionSummary | null } | { ok: false }> {
  try {
    const query =
      `${supabaseUrl}/rest/v1/user_subscriptions` +
      `?user_id=eq.${encodeURIComponent(userId)}` +
      "&select=user_id,provider,provider_subscription_id,provider_customer_id,price_id,status,cancel_at_period_end,current_period_end,grace_ends_at,last_event_created" +
      "&limit=1";
    const res = await fetchWithTimeout(
      query,
      {
        method: "GET",
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      },
      SUBSCRIPTIONS_RPC_TIMEOUT_MS,
    );

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      console.warn(`[subscriptions] select user_subscriptions failed HTTP ${res.status}`);
      return { ok: false };
    }

    const rows = (await res.json()) as UserSubscriptionSummary[];
    return {
      ok: true,
      row: Array.isArray(rows) && rows[0] ? rows[0] : null,
    };
  } catch (err) {
    console.warn(
      `[subscriptions] select user_subscriptions error: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return { ok: false };
  }
}

export async function hasProcessedWebhookEvent(
  supabaseUrl: string,
  serviceRoleKey: string,
  eventId: string,
): Promise<{ ok: true; processed: boolean } | { ok: false }> {
  try {
    const query =
      `${supabaseUrl}/rest/v1/processed_webhook_events` +
      `?event_id=eq.${encodeURIComponent(eventId)}` +
      "&select=event_id&limit=1";
    const res = await fetchWithTimeout(
      query,
      {
        method: "GET",
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      },
      SUBSCRIPTIONS_RPC_TIMEOUT_MS,
    );

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      console.warn(`[subscriptions] select processed_webhook_events failed HTTP ${res.status}`);
      return { ok: false };
    }

    const rows = (await res.json()) as Array<{ event_id: string }>;
    return {
      ok: true,
      processed: Array.isArray(rows) && rows.length > 0,
    };
  } catch (err) {
    console.warn(
      `[subscriptions] select processed_webhook_events error: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return { ok: false };
  }
}

export async function syncSubscriptionWebhook(
  supabaseUrl: string,
  serviceRoleKey: string,
  params: {
    eventId: string;
    eventCreated: number;
    userId: string;
    provider: "stripe";
    providerSubscriptionId: string;
    providerCustomerId: string;
    priceId: string;
    status: SubscriptionStatus;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
  },
): Promise<
  { ok: true; alreadyProcessed: boolean; applied: boolean; tombstoned?: boolean } | { ok: false }
> {
  try {
    const res = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/rpc/sync_subscription_webhook`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({
          p_event_id: params.eventId,
          p_event_created: params.eventCreated,
          p_user_id: params.userId,
          p_provider: params.provider,
          p_provider_subscription_id: params.providerSubscriptionId,
          p_provider_customer_id: params.providerCustomerId,
          p_price_id: params.priceId,
          p_status: params.status,
          p_cancel_at_period_end: params.cancelAtPeriodEnd,
          p_current_period_end: params.currentPeriodEnd,
        }),
      },
      SUBSCRIPTIONS_RPC_TIMEOUT_MS,
    );

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      console.warn(`[subscriptions] sync_subscription_webhook failed HTTP ${res.status}`);
      return { ok: false };
    }

    const rows = (await res.json()) as Array<{
      already_processed?: boolean;
      applied?: boolean;
      tombstoned?: boolean;
    }>;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row || typeof row.already_processed !== "boolean" || typeof row.applied !== "boolean") {
      return { ok: false };
    }

    return {
      ok: true,
      alreadyProcessed: row.already_processed,
      applied: row.applied,
      tombstoned: Boolean(row.tombstoned),
    };
  } catch (err) {
    console.warn(
      `[subscriptions] sync_subscription_webhook error: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return { ok: false };
  }
}

export async function hasPendingSubscriptionCancellation(
  supabaseUrl: string,
  serviceRoleKey: string,
  subscriptionId: string,
): Promise<{ ok: true; pending: boolean } | { ok: false }> {
  try {
    const query =
      `${supabaseUrl}/rest/v1/pending_subscription_cancellations` +
      `?provider_subscription_id=eq.${encodeURIComponent(subscriptionId)}` +
      "&select=provider_subscription_id&limit=1";
    const res = await fetchWithTimeout(
      query,
      {
        method: "GET",
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      },
      SUBSCRIPTIONS_RPC_TIMEOUT_MS,
    );

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      console.warn(
        `[subscriptions] select pending_subscription_cancellations failed HTTP ${res.status}`,
      );
      return { ok: false };
    }

    const rows = (await res.json()) as Array<{ provider_subscription_id: string }>;
    return {
      ok: true,
      pending: Array.isArray(rows) && rows.length > 0,
    };
  } catch (err) {
    console.warn(
      `[subscriptions] select pending_subscription_cancellations error: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return { ok: false };
  }
}

export async function deletePendingSubscriptionCancellation(
  supabaseUrl: string,
  serviceRoleKey: string,
  subscriptionId: string,
): Promise<boolean> {
  try {
    const url =
      `${supabaseUrl}/rest/v1/pending_subscription_cancellations` +
      `?provider_subscription_id=eq.${encodeURIComponent(subscriptionId)}`;
    const res = await fetchWithTimeout(
      url,
      {
        method: "DELETE",
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      },
      SUBSCRIPTIONS_RPC_TIMEOUT_MS,
    );
    void res.body?.cancel().catch(() => {});
    if (!res.ok) {
      console.warn(
        `[subscriptions] delete pending_subscription_cancellations failed HTTP ${res.status}`,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.warn(
      `[subscriptions] delete pending_subscription_cancellations error: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return false;
  }
}

export async function deleteUserAccountData(
  supabaseUrl: string,
  serviceRoleKey: string,
  params: {
    userId: string;
    canceledSubscriptionId?: string | null;
    pendingCancelSubscriptionId?: string | null;
    pendingCancelError?: string | null;
    subjectDigest?: string | null;
    previousSubjectDigest?: string | null;
  },
): Promise<{ ok: true; billingCancellationPending: boolean } | { ok: false }> {
  try {
    const res = await fetchWithTimeout(
      `${supabaseUrl}/rest/v1/rpc/delete_user_account_data`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({
          p_user_id: params.userId,
          p_canceled_subscription_id: params.canceledSubscriptionId ?? null,
          p_pending_cancel_subscription_id: params.pendingCancelSubscriptionId ?? null,
          p_pending_cancel_error: params.pendingCancelError ?? null,
          p_subject_digest: params.subjectDigest ?? null,
          p_previous_subject_digest: params.previousSubjectDigest ?? null,
        }),
      },
      SUBSCRIPTIONS_RPC_TIMEOUT_MS,
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      console.warn(`[subscriptions] delete_user_account_data failed HTTP ${res.status}`);
      return { ok: false };
    }
    const rows = (await res.json()) as Array<{ billing_cancellation_pending?: boolean }>;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row || typeof row.billing_cancellation_pending !== "boolean") {
      return { ok: false };
    }
    return {
      ok: true,
      billingCancellationPending: row.billing_cancellation_pending,
    };
  } catch (err) {
    console.warn(
      `[subscriptions] delete_user_account_data error: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return { ok: false };
  }
}
