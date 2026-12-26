/**
 * Validate the taxpayer-issued ATK Unique Fiscalization Code without assuming
 * a format that ATK has not published as a stable public validation contract.
 * The value is an identifier, not an Application ID, POS number or ARBK unit.
 *
 * Accept unknown input because this boundary is fed by untrusted JSON. Invalid
 * JSON types must become a validation error (HTTP 4xx at the caller), not a
 * TypeError that is accidentally surfaced as an internal server error.
 */
export function normalizeUniqueFiscalizationCode(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Kodi Unik për Fiskalizim i lëshuar nga ATK në EDI është i detyrueshëm.");
  }

  const normalized = value.trim();
  if (!normalized) {
    throw new Error("Kodi Unik për Fiskalizim i lëshuar nga ATK në EDI është i detyrueshëm.");
  }
  if (/[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new Error("Kodi Unik për Fiskalizim përmban karaktere të pavlefshme.");
  }
  if (normalized.length > 128) {
    throw new Error("Kodi Unik për Fiskalizim është shumë i gjatë.");
  }
  return normalized;
}
