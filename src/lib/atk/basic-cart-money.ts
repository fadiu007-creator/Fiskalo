export type BasicCartMoneyLine = {
  unitPrice: number | string;
  quantity: number | string;
  vatRate: number | string;
};

export type BasicCartMoneyTotals =
  | {
      valid: true;
      subtotalCents: number;
      vatCents: number;
      totalCents: number;
      error: null;
    }
  | {
      valid: false;
      subtotalCents: 0;
      vatCents: 0;
      totalCents: 0;
      error: string;
    };

const PRICE_SCALE = 4;
const QUANTITY_SCALE = 3;
const PRICE_QUANTITY_TO_CENTS = BigInt(100_000);
const MAX_NUMERIC_12_SCALED = BigInt("999999999999");
const MAX_NUMERIC_12_2_CENTS = BigInt("999999999999");
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const SUPPORTED_VAT_RATE_SCALED = [BigInt(0), BigInt(800), BigInt(1800)];

function toScaledDecimal(value: number | string, scale: number, field: string): bigint {
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new TypeError(`${field} must be a finite decimal value.`);
  }

  const source = String(value).trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(source);
  if (!match) throw new TypeError(`${field} must be a non-negative decimal value.`);

  const fraction = match[2] ?? "";
  if (fraction.length > scale) {
    throw new RangeError(`${field} supports at most ${scale} decimal places.`);
  }

  const scaleFactor = BigInt(10) ** BigInt(scale);
  const whole = BigInt(match[1]);
  const fractional = BigInt((fraction + "0".repeat(scale)).slice(0, scale) || "0");
  const scaled = whole * scaleFactor + fractional;
  if (scaled > MAX_NUMERIC_12_SCALED) {
    throw new RangeError(`${field} exceeds the PostgreSQL numeric(12,${scale}) range.`);
  }
  return scaled;
}

function roundPositiveRatio(numerator: bigint, denominator: bigint): bigint {
  if (numerator < BigInt(0) || denominator <= BigInt(0)) {
    throw new RangeError("Monetary rounding requires a non-negative numerator and positive denominator.");
  }
  return (numerator + denominator / BigInt(2)) / denominator;
}

function assertNumeric12_2(value: bigint, field: string): void {
  if (value > MAX_NUMERIC_12_2_CENTS) {
    throw new RangeError(`${field} exceeds the PostgreSQL numeric(12,2) range.`);
  }
}

function toSafeNumber(value: bigint, field: string): number {
  if (value > MAX_SAFE_BIGINT) throw new RangeError(`${field} exceeds the safe integer range.`);
  return Number(value);
}

function calculateLine(line: BasicCartMoneyLine): { netCents: bigint; vatCents: bigint } {
  const price = toScaledDecimal(line.unitPrice, PRICE_SCALE, "Unit price");
  const quantity = toScaledDecimal(line.quantity, QUANTITY_SCALE, "Quantity");
  if (quantity <= BigInt(0)) throw new RangeError("Quantity must be greater than zero.");

  const vatRateScaled = toScaledDecimal(line.vatRate, 2, "VAT rate");
  if (!SUPPORTED_VAT_RATE_SCALED.includes(vatRateScaled)) {
    throw new RangeError("VAT rate must be 0, 8 or 18 percent.");
  }
  const vatRatePercent = vatRateScaled / BigInt(100);

  // PostgreSQL calculates round(price * quantity, 2) using exact numeric
  // arithmetic. Keep the same per-line rounding instead of IEEE-754 Math.round.
  const netCents = roundPositiveRatio(price * quantity, PRICE_QUANTITY_TO_CENTS);
  assertNumeric12_2(netCents, "Line net");

  // The stored net is already cents. PostgreSQL then rounds net * VAT / 100
  // to cents, also using exact numeric arithmetic.
  const vatCents = roundPositiveRatio(netCents * vatRatePercent, BigInt(100));
  assertNumeric12_2(vatCents, "Line VAT");

  const grossCents = netCents + vatCents;
  assertNumeric12_2(grossCents, "Line total");
  return { netCents, vatCents };
}

/**
 * Calculates the Basic POS cart exactly like fiskalo_basic_create_sale_with_payments:
 * round each product's net amount to cents, calculate VAT from that rounded net,
 * then sum the line values. It also enforces the PostgreSQL numeric(12,4),
 * numeric(12,3) and numeric(12,2) column bounds used by the checkout RPC.
 */
export function calculateBasicCartTotals(lines: readonly BasicCartMoneyLine[]): BasicCartMoneyTotals {
  try {
    let subtotal = BigInt(0);
    let vat = BigInt(0);

    for (const line of lines) {
      const amounts = calculateLine(line);
      subtotal += amounts.netCents;
      vat += amounts.vatCents;
      assertNumeric12_2(subtotal, "Cart subtotal");
      assertNumeric12_2(vat, "Cart VAT");
      assertNumeric12_2(subtotal + vat, "Cart total");
    }

    const total = subtotal + vat;
    return {
      valid: true,
      subtotalCents: toSafeNumber(subtotal, "Cart subtotal"),
      vatCents: toSafeNumber(vat, "Cart VAT"),
      totalCents: toSafeNumber(total, "Cart total"),
      error: null,
    };
  } catch (error) {
    return {
      valid: false,
      subtotalCents: 0,
      vatCents: 0,
      totalCents: 0,
      error: error instanceof Error ? error.message : "Cart contains an invalid monetary value.",
    };
  }
}
