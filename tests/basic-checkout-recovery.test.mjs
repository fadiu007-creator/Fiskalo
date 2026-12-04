import assert from "node:assert/strict";
import test from "node:test";
import {
  decideBasicFiscalRetry,
  normalizeBasicFiscalTransactionId,
  restoreBasicPaymentAllocations,
} from "../src/lib/pos/basic-checkout-recovery.ts";

test("restores canonical stored mixed-tender allocations without using current prices", () => {
  const result = restoreBasicPaymentAllocations({
    total: "119.00",
    payment_method: "mixed",
    payment_allocations: [
      { method: "card", amount_cents: 5000 },
      { method: "cash", amount_cents: 6900 },
    ],
  });
  assert.deepEqual(result, [
    { method: "card", amountCents: 5000 },
    { method: "cash", amountCents: 6900 },
  ]);
});

test("restores legacy single-tender sales when JSON allocations are absent", () => {
  assert.deepEqual(restoreBasicPaymentAllocations({
    total: "12.30",
    payment_method: "bank_transfer",
    payment_allocations: null,
  }), [{ method: "bank_transfer", amountCents: 1230 }]);
});

test("rejects ambiguous or corrupt stored payment allocations", () => {
  const base = { total: "10.00", payment_method: "mixed" };
  assert.equal(restoreBasicPaymentAllocations({ ...base, payment_allocations: null }), null);
  assert.equal(restoreBasicPaymentAllocations({
    ...base,
    payment_allocations: [{ method: "cash", amount_cents: 999 }],
  }), null);
  assert.equal(restoreBasicPaymentAllocations({
    ...base,
    payment_allocations: [
      { method: "cash", amount_cents: 500 },
      { method: "cash", amount_cents: 500 },
    ],
  }), null);
  assert.equal(restoreBasicPaymentAllocations({
    ...base,
    payment_allocations: [{ method: "mixed", amount_cents: 1000 }],
  }), null);
  assert.equal(restoreBasicPaymentAllocations({
    ...base,
    payment_allocations: [{ method: "cash", amount_cents: 1000.5 }],
  }), null);
  assert.equal(restoreBasicPaymentAllocations({
    ...base,
    payment_allocations: [{ method: "cash", amount_cents: "9000000000000001" }],
  }), null);
});

test("normalizes exact uint64 transaction IDs and rejects unsafe numeric values", () => {
  assert.equal(normalizeBasicFiscalTransactionId("18446744073709551615"), "18446744073709551615");
  assert.equal(normalizeBasicFiscalTransactionId("00042"), "42");
  assert.equal(normalizeBasicFiscalTransactionId(42), "42");
  assert.equal(normalizeBasicFiscalTransactionId(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(normalizeBasicFiscalTransactionId("18446744073709551616"), null);
  assert.equal(normalizeBasicFiscalTransactionId("0"), null);
  assert.equal(normalizeBasicFiscalTransactionId("1.0"), null);
});

test("submits only when neither the server ledger nor local outbox has a prior attempt", () => {
  assert.deepEqual(decideBasicFiscalRetry(null, null), { action: "submit" });
  assert.equal(decideBasicFiscalRetry(null, null, true).action, "reconcile");
});

test("recovers an accepted server document without another ATK request", () => {
  assert.deepEqual(decideBasicFiscalRetry(
    { state: "prepared", transactionId: null },
    { submissionState: "accepted", transactionId: "18446744073709551614" },
  ), { action: "recover_accepted", transactionId: "18446744073709551614" });
  assert.deepEqual(decideBasicFiscalRetry(
    null,
    { submissionState: "accepted", transactionId: "42" },
  ), { action: "recover_accepted", transactionId: "42" });
  for (const state of ["queued", "cloud_queued", "needs_reconciliation"]) {
    assert.deepEqual(decideBasicFiscalRetry(
      { state, transactionId: null },
      { submissionState: "accepted", transactionId: "42" },
    ), { action: "recover_accepted", transactionId: "42" });
  }
});

test("blocks retries when a local outbox exists but no server status is available", () => {
  assert.equal(decideBasicFiscalRetry(
    { state: "prepared", transactionId: null },
    null,
  ).action, "reconcile");
  assert.equal(decideBasicFiscalRetry(
    { state: "accepted", transactionId: "42" },
    null,
  ).action, "reconcile");
});

test("blocks queued, submitted, rejected and ambiguous server documents", () => {
  for (const submissionState of ["queued", "submitted", "rejected", "needs_reconciliation"]) {
    assert.equal(decideBasicFiscalRetry(null, {
      submissionState,
      transactionId: null,
    }).action, "reconcile");
  }
});

test("blocks conflicting or unreadable local and server transaction identities", () => {
  assert.equal(decideBasicFiscalRetry(
    { state: "accepted", transactionId: "41" },
    { submissionState: "accepted", transactionId: "42" },
  ).action, "reconcile");
  assert.equal(decideBasicFiscalRetry(
    { state: "rejected", transactionId: null },
    { submissionState: "accepted", transactionId: "42" },
  ).action, "reconcile");
  assert.equal(decideBasicFiscalRetry(
    null,
    { submissionState: "accepted", transactionId: 9007199254740992 },
  ).action, "reconcile");
});


test("enforces the PostgreSQL numeric(12,2) sale-total ceiling during recovery", () => {
  const maximum = "9999999999.99";
  assert.deepEqual(restoreBasicPaymentAllocations({
    total: maximum,
    payment_method: "cash",
    payment_allocations: [{ method: "cash", amount_cents: 999999999999 }],
  }), [{ method: "cash", amountCents: 999999999999 }]);

  assert.equal(restoreBasicPaymentAllocations({
    total: "10000000000.00",
    payment_method: "cash",
    payment_allocations: [{ method: "cash", amount_cents: 1000000000000 }],
  }), null);

  assert.equal(restoreBasicPaymentAllocations({
    total: maximum,
    payment_method: "cash",
    payment_allocations: [{ method: "cash", amount_cents: 1000000000000 }],
  }), null);
});
