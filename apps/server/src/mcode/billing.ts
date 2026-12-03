import { fail, object, type Request, type Session } from "./upstream.ts";

export function validateBillingRange(start: number, end: number) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start <= 0 ||
    end <= start ||
    end - start > 30 * 86400
  )
    fail("Invalid settlement period.");
}

function positiveDecimal(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const match = /^(\d{1,64})(?:\.(\d{1,64}))?(?:e([+-]?\d{1,3}))?$/i.exec(String(value));
  if (!match) return null;
  const fraction = match[2] ?? "";
  const scale = fraction.length - Number(match[3] ?? 0);
  const digits = BigInt(match[1] + fraction);
  return digits > 0n
    ? {
        numerator: digits * 10n ** BigInt(Math.max(0, -scale)),
        denominator: 10n ** BigInt(Math.max(0, scale)),
      }
    : null;
}

function decimalString(numerator: bigint, denominator: bigint) {
  const magnitude = numerator < 0n ? -numerator : numerator;
  let factor = denominator;
  let scaleLimit = 0;
  for (const prime of [2n, 5n]) {
    let power = 0;
    while (factor % prime === 0n) {
      factor /= prime;
      power++;
    }
    scaleLimit = Math.max(scaleLimit, power);
  }
  const places = magnitude % factor === 0n ? scaleLimit : 28;
  let remainder = magnitude % denominator;
  let digits = "";
  // Non-terminating ratios use the platform decimal's 28 fractional places.
  while (remainder && digits.length < places) {
    remainder *= 10n;
    digits += String(remainder / denominator);
    remainder %= denominator;
  }
  const scale = 10n ** BigInt(digits.length);
  const scaled =
    (magnitude / denominator) * scale +
    BigInt(digits || 0) +
    (remainder * 2n >= denominator ? 1n : 0n);
  const fraction = String(scaled % scale)
    .padStart(digits.length, "0")
    .replace(/0+$/, "");
  return (
    (numerator < 0n && scaled ? "-" : "") +
    String(scaled / scale) +
    (fraction ? "." + fraction : "")
  );
}

export function settlementCharge(quota: unknown, units: Record<string, unknown>) {
  const unknown = { amount: null, symbol: null };
  if (typeof quota !== "bigint" && !(typeof quota === "number" && Number.isSafeInteger(quota)))
    return unknown;
  const kind = units.quota_display_type;
  if (kind === "TOKENS") return { amount: String(quota), symbol: "" };
  const symbol =
    kind === "USD"
      ? "$"
      : kind === "CNY"
        ? "¥"
        : kind === "CUSTOM"
          ? units.custom_currency_symbol
          : null;
  if (
    typeof symbol !== "string" ||
    !symbol.trim() ||
    [...symbol].length > 16 ||
    /\p{Cc}/u.test(symbol)
  )
    return unknown;
  const unit = positiveDecimal(units.quota_per_unit);
  const rate = positiveDecimal(
    kind === "USD"
      ? 1
      : kind === "CNY"
        ? units.usd_exchange_rate
        : units.custom_currency_exchange_rate,
  );
  if (!unit || !rate) return unknown;
  return {
    amount: decimalString(
      BigInt(quota) * rate.numerator * unit.denominator,
      rate.denominator * unit.numerator,
    ),
    symbol,
  };
}

export async function fetchBilling(request: Request, session: Session, start: number, end: number) {
  validateBillingRange(start, end);
  const [usage, status] = await Promise.all([
    request("/api/data/self?start_timestamp=" + start + "&end_timestamp=" + end, session),
    request("/api/status")
      .then((reply) => (reply.body.success === true ? object(reply.body.data) : {}))
      .catch(() => ({})),
  ]);
  const summary = object(usage.body.summary);
  if (
    usage.body.success !== true ||
    summary.source !== "retained_settlement_logs_v1" ||
    summary.start_timestamp !== start ||
    summary.end_timestamp !== end
  )
    return fail("Invalid settlement summary.");
  const count = (v: unknown) =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
  return {
    ...settlementCharge(summary.quota, status),
    requests: count(summary.requests),
    tokens: count(summary.tokens),
    periodStart: start,
    periodEnd: end,
  };
}
