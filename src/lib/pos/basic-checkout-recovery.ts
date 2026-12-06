import {
  isPaymentMethod,
  parseEuroAmountToCents,
  type PaymentAllocation,
} from "../atk/payment-allocation.ts";

// fiskalo_basic_sales.total and payment totals are numeric(12,2): ten
// integral digits and two fractional digits. Keep recovery validation aligned
// with the durable PostgreSQL contract, not merely Number.MAX_SAFE_INTEGER.
const MAX_SALE_TOTAL_CENTS = 999_999_999_999;
const MAX_UINT64_DECIMAL = "18446744073709551615";

type StoredSalePaymentSnapshot = {
  payment_method?: unknown;
  payment_allocations?: unknown;
  total?: unknown;
};

function readIntegerCents(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 && value <= MAX_SALE_TOTAL_CENTS
      ? value
      : null;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= MAX_SALE_TOTAL_CENTS
    ? parsed
    : null;
}

/**
 * Restore the immutable tender allocation stored with an existing sale.
 * This is used only for an idempotent retry: the browser's current product
 * prices must not be allowed to rewrite the original payment request.
 */
export function restoreBasicPaymentAllocations(
  sale: StoredSalePaymentSnapshot,
): PaymentAllocation[] | null {
  if (!sale || (typeof sale.total !== "string" && typeof sale.total !== "number")) return null;
  const totalCents = parseEuroAmountToCents(String(sale.total));
  if (totalCents === null || totalCents > MAX_SALE_TOTAL_CENTS) return null;

  if (sale.payment_allocations !== null && sale.payment_allocations !== undefined) {
    if (!Array.isArray(sale.payment_allocations) ||
        sale.payment_allocations.length < 1 ||
        sale.payment_allocations.length > 6) return null;

    const seen = new Set<string>();
    const allocations: PaymentAllocation[] = [];
    let sum = 0;

    for (const item of sale.payment_allocations) {
      if (!item || typeof item !== "object") return null;
      const record = item as Record<string, unknown>;
      if (typeof record.method !== "string" || !isPaymentMethod(record.method) || seen.has(record.method)) {
        return null;
      }
      const amountCents = readIntegerCents(record.amount_cents);
      if (amountCents === null || sum > MAX_SALE_TOTAL_CENTS - amountCents) return null;
      seen.add(record.method);
      sum += amountCents;
      allocations.push({ method: record.method, amountCents });
    }

    if (sum !== totalCents) return null;
    return allocations.sort((a, b) => a.method.localeCompare(b.method));
  }

  // Older sales predate JSON payment allocations. They can be retried only
  // when their single legacy tender is unambiguous; "mixed" is not recoverable.
  if (typeof sale.payment_method !== "string" || !isPaymentMethod(sale.payment_method)) return null;
  return [{ method: sale.payment_method, amountCents: totalCents }];
}

export type BasicFiscalRetryDecision =
  | { action: "submit" }
  | { action: "recover_accepted"; transactionId: string }
  | { action: "reconcile"; reason: string };

export function normalizeBasicFiscalTransactionId(value: unknown): string | null {
  let raw: string;
  if (typeof value === "string") {
    raw = value;
  } else if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    raw = String(value);
  } else {
    return null;
  }

  // Compare canonical decimal strings so uint64 identifiers never depend
  // on JS Number precision or runtime BigInt parsing support.
  if (!/^\\d{1,20}$/.test(raw)) return null;
  const canonical = raw.replace(/^0+/, "");
  if (!canonical) return null;
  if (
    canonical.length > MAX_UINT64_DECIMAL.length ||
    (canonical.length === MAX_UINT64_DECIMAL.length &&
      canonical > MAX_UINT64_DECIMAL)
  ) return null;
  return canonical;
}

/**
 * Never submit a coupon when either the durable server ledger or the local
 * encrypted outbox indicates a prior attempt. An accepted server record is
 * recoverable only with an exact uint64 transaction ID.
 */
export function decideBasicFiscalRetry(
  localOutbox: { state: string; transactionId: string | null } | null,
  serverDocument: { submissionState: string; transactionId: unknown } | null,
  existingSaleFoundBeforeAttempt = false,
): BasicFiscalRetryDecision {
  if (!localOutbox && !serverDocument) {
    if (existingSaleFoundBeforeAttempt) {
      return {
        action: "reconcile",
        reason: "An existing sale has no server fiscal status or local outbox record; the prior ATK submission state cannot be proven.",
      };
    }
    return { action: "submit" };
  }

  if (serverDocument) {
    if (serverDocument.submissionState !== "accepted") {
      return {
        action: "reconcile",
        reason: "A server fiscal document already exists with state " +
          String(serverDocument.submissionState) + "; automatic resubmission is blocked.",
      };
    }

    const serverTransactionId = normalizeBasicFiscalTransactionId(serverDocument.transactionId);
    if (!serverTransactionId) {
      return {
        action: "reconcile",
        reason: "The server-accepted fiscal document has no safely readable uint64 transaction ID; manual reconciliation is required.",
      };
    }

    if (localOutbox) {
      if (!["prepared", "accepted", "queued", "cloud_queued", "needs_reconciliation", "rejected"].includes(localOutbox.state)) {
        return {
          action: "reconcile",
          reason: "The local fiscal outbox has an unknown state; manual reconciliation is required.",
        };
      }
      if (localOutbox.state === "rejected") {
        return {
          action: "reconcile",
          reason: "The local outbox rejection conflicts with the server acceptance; manual reconciliation is required.",
        };
      }
      if (localOutbox.transactionId !== null) {
        const localTransactionId = normalizeBasicFiscalTransactionId(localOutbox.transactionId);
        if (!localTransactionId || localTransactionId !== serverTransactionId) {
          return {
            action: "reconcile",
            reason: "The local and server fiscal transaction IDs do not match; automatic recovery is blocked.",
          };
        }
      }
    }

    return { action: "recover_accepted", transactionId: serverTransactionId };
  }

  return {
    action: "reconcile",
    reason: "A local fiscal outbox record exists without a matching server fiscal status; reconcile before any resubmission.",
  };
}
