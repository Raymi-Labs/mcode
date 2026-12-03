import { expect, it } from "@effect/vitest";
import { fetchBilling, settlementCharge, validateBillingRange } from "./billing.ts";
import { httpRequest } from "./upstream.ts";

it("keeps refunds and small amounts at their native precision", () => {
  expect(
    settlementCharge(-9007199254740993n, {
      quota_display_type: "CUSTOM",
      quota_per_unit: "1e18",
      custom_currency_symbol: "⚡",
      custom_currency_exchange_rate: "0.0001",
    }),
  ).toEqual({ amount: "-0.0000009007199254740993", symbol: "⚡" });
  expect(settlementCharge(1, { quota_display_type: "USD", quota_per_unit: "1e30" }).amount).toBe(
    "0." + "0".repeat(29) + "1",
  );
  expect(settlementCharge(0, { quota_per_unit: 500000 })).toEqual({ amount: null, symbol: null });
  for (const [start, end] of [
    [0, 1],
    [2, 1],
    [1, 2592002],
  ] as const)
    expect(() => validateBillingRange(start, end)).toThrow();
});

it("distinguishes authenticated stats failures from expired sessions", async () => {
  for (const authenticated of [true, false]) {
    const request = httpRequest("https://mock.invalid", async () =>
      Response.json({ success: false }, { headers: authenticated ? { "auth-version": "1" } : {} }),
    );
    const result = fetchBilling(request, { cookie: "session" }, 1, 2);
    await expect(result).rejects.toMatchObject(
      authenticated ? { message: "Platform rejected the request." } : { reason: "unauthenticated" },
    );
  }
});

it("preserves numeric JSON lexemes and rejects summaries for a different window", async () => {
  const usage =
    '{"success":true,"summary":{"source":"retained_settlement_logs_v1","start_timestamp":10,"end_timestamp":20,"quota":-9007199254740993,"requests":2,"tokens":5}}';
  const units =
    '{"success":true,"data":{"quota_display_type":"CUSTOM","quota_per_unit":1e18,"custom_currency_exchange_rate":0.00010000000000000001,"custom_currency_symbol":"¤"}}';
  const request = httpRequest(
    "https://mock.invalid",
    async (url) => new Response(String(url).includes("/api/status") ? units : usage),
  );
  expect(await fetchBilling(request, { cookie: "c" }, 10, 20)).toMatchObject({
    amount: "-0.00000090071992547409939007199254740993",
    symbol: "¤",
    requests: 2,
    tokens: 5,
  });
  await expect(fetchBilling(request, { cookie: "c" }, 10, 21)).rejects.toThrow(
    "Invalid settlement summary",
  );
});
