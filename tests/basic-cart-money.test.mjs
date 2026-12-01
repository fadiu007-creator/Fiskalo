import assert from "node:assert/strict";
import test from "node:test";
import { calculateBasicCartTotals } from "../src/lib/atk/basic-cart-money.ts";

test("matches PostgreSQL half-cent rounding for a four-decimal unit price", () => {
  assert.deepEqual(calculateBasicCartTotals([
    { unitPrice: "1.0050", quantity: "1.000", vatRate: 18 },
  ]), {
    valid: true,
    subtotalCents: 101,
    vatCents: 18,
    totalCents: 119,
    error: null,
  });
});

test("rounds fractional quantities exactly before calculating VAT", () => {
  const result = calculateBasicCartTotals([
    { unitPrice: "0.3333", quantity: "1.500", vatRate: 8 },
  ]);
  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.subtotalCents, 50);
    assert.equal(result.vatCents, 4);
    assert.equal(result.totalCents, 54);
  }
});

test("rounds each product line before summing, matching the database checkout RPC", () => {
  const result = calculateBasicCartTotals([
    { unitPrice: "0.0050", quantity: "1.000", vatRate: 18 },
    { unitPrice: "0.0050", quantity: "1.000", vatRate: 18 },
  ]);
  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.subtotalCents, 2);
    assert.equal(result.vatCents, 0);
    assert.equal(result.totalCents, 2);
  }
});

test("supports all ATK VAT rates and preserves exempt versus zero-rate numeric parity", () => {
  for (const vatRate of [0, 8, 18]) {
    const result = calculateBasicCartTotals([
      { unitPrice: "10.0000", quantity: "1.000", vatRate },
    ]);
    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.subtotalCents, 1000);
      assert.equal(result.vatCents, vatRate * 10);
      assert.equal(result.totalCents, 1000 + vatRate * 10);
    }
  }
});

test("rejects precision the Basic database columns cannot store", () => {
  assert.equal(calculateBasicCartTotals([
    { unitPrice: "1.00001", quantity: "1.000", vatRate: 18 },
  ]).valid, false);
  assert.equal(calculateBasicCartTotals([
    { unitPrice: "1.0000", quantity: "1.0001", vatRate: 18 },
  ]).valid, false);
});

test("rejects negative, zero-quantity, invalid-rate and non-decimal values", () => {
  for (const line of [
    { unitPrice: "-1.00", quantity: "1.000", vatRate: 18 },
    { unitPrice: "1.00", quantity: "0.000", vatRate: 18 },
    { unitPrice: "1.00", quantity: "1.000", vatRate: 7 },
    { unitPrice: "NaN", quantity: "1.000", vatRate: 18 },
  ]) {
    assert.equal(calculateBasicCartTotals([line]).valid, false);
  }
});

test("matches PostgreSQL two-stage rounding for multi-quantity line displays", () => {
  const reducedVat = calculateBasicCartTotals([
    { unitPrice: "1.0007", quantity: "20.000", vatRate: 8 },
  ]);
  assert.equal(reducedVat.valid, true);
  if (reducedVat.valid) {
    assert.equal(reducedVat.subtotalCents, 2001);
    assert.equal(reducedVat.vatCents, 160);
    assert.equal(reducedVat.totalCents, 2161);
  }

  const standardVat = calculateBasicCartTotals([
    { unitPrice: "1.0005", quantity: "50.000", vatRate: 18 },
  ]);
  assert.equal(standardVat.valid, true);
  if (standardVat.valid) {
    assert.equal(standardVat.subtotalCents, 5003);
    assert.equal(standardVat.vatCents, 901);
    assert.equal(standardVat.totalCents, 5904);
  }
});

test("accepts the exact PostgreSQL numeric(12,2) maximum and numeric(12,4)/(12,3) input bounds", () => {
  const maximumMoney = calculateBasicCartTotals([
    { unitPrice: "99999999.9999", quantity: "100.000", vatRate: 0 },
  ]);
  assert.equal(maximumMoney.valid, true);
  if (maximumMoney.valid) {
    assert.equal(maximumMoney.subtotalCents, 999999999999);
    assert.equal(maximumMoney.vatCents, 0);
    assert.equal(maximumMoney.totalCents, 999999999999);
  }

  const maximumQuantity = calculateBasicCartTotals([
    { unitPrice: "0.0000", quantity: "999999999.999", vatRate: 0 },
  ]);
  assert.equal(maximumQuantity.valid, true);
  if (maximumQuantity.valid) {
    assert.equal(maximumQuantity.subtotalCents, 0);
    assert.equal(maximumQuantity.totalCents, 0);
  }
});

test("rejects unit prices and quantities above PostgreSQL numeric(12,scale) bounds", () => {
  assert.equal(calculateBasicCartTotals([
    { unitPrice: "100000000.0000", quantity: "1.000", vatRate: 0 },
  ]).valid, false);

  assert.equal(calculateBasicCartTotals([
    { unitPrice: "0.0000", quantity: "1000000000.000", vatRate: 0 },
  ]).valid, false);
});

test("rejects line net, line gross and aggregate totals above numeric(12,2)", () => {
  const lineNetOverflow = calculateBasicCartTotals([
    { unitPrice: "99999999.9999", quantity: "101.000", vatRate: 0 },
  ]);
  assert.equal(lineNetOverflow.valid, false);

  const lineGrossOverflow = calculateBasicCartTotals([
    { unitPrice: "85000000.0000", quantity: "100.000", vatRate: 18 },
  ]);
  assert.equal(lineGrossOverflow.valid, false);

  const aggregateOverflow = calculateBasicCartTotals([
    { unitPrice: "60000000.0000", quantity: "100.000", vatRate: 0 },
    { unitPrice: "60000000.0000", quantity: "100.000", vatRate: 0 },
  ]);
  assert.equal(aggregateOverflow.valid, false);
});

test("rejects totals that cannot be represented safely in browser integer cents", () => {
  const result = calculateBasicCartTotals([
    { unitPrice: "99999999.9999", quantity: "999999999.999", vatRate: 18 },
  ]);
  assert.equal(result.valid, false);
});


test("accepts exact ATK VAT percentages and rejects excess decimal precision", () => {
  for (const vatRate of ["0.00", "8.00", "18.00", 0, 8, 18]) {
    assert.equal(calculateBasicCartTotals([
      { unitPrice: "10.0000", quantity: "1.000", vatRate },
    ]).valid, true);
  }

  for (const vatRate of ["8.001", "8.0000000000000001", "18.0001", "7.99"]) {
    assert.equal(calculateBasicCartTotals([
      { unitPrice: "10.0000", quantity: "1.000", vatRate },
    ]).valid, false);
  }
});
