import { expect, it } from "@effect/vitest";
import * as S from "effect/Schema";
import { CLIENT_GUARDED_RPC_SCOPES } from "../clientRpcPermissions.ts";
import { AuthOrchestrationReadScope, AuthProvidersManageScope } from "../auth.ts";
import { McodeSharedTokenStatus, mcodeMethods, mcodeRpcs } from "./platform.ts";
const acceptsProvider = S.is(
  mcodeRpcs.find((rpc) => rpc._tag === mcodeMethods.mcodePlatformStartBrowserLogin)!.payloadSchema,
);
it("requires provider management for credential operations and decodes browser provider choices", () => {
  for (const method of [
    mcodeMethods.mcodePlatformLoginPassword,
    mcodeMethods.mcodePlatformVerifyTwoFactor,
    mcodeMethods.mcodePlatformStartBrowserLogin,
    mcodeMethods.mcodePlatformPollBrowserLogin,
    mcodeMethods.mcodePlatformCancelBrowserLogin,
    mcodeMethods.mcodePlatformRepairToken,
    mcodeMethods.mcodePlatformRefresh,
    mcodeMethods.mcodePlatformLogout,
  ])
    expect(CLIENT_GUARDED_RPC_SCOPES[method]).toBe(AuthProvidersManageScope);
  expect(CLIENT_GUARDED_RPC_SCOPES[mcodeMethods.mcodePlatformGetBillingSummary]).toBe(
    AuthOrchestrationReadScope,
  );
  expect(acceptsProvider({ provider: "google" })).toBe(true);
  expect(acceptsProvider({ provider: "custom" })).toBe(false);
});

it("decodes cached token statuses with and without a diagnosis", () => {
  const status = { state: "invalid", tokenId: 3, primaryGroup: null, routedGroups: [] };
  const decode = S.decodeUnknownSync(McodeSharedTokenStatus);
  expect(decode(status)).toEqual(status);
  expect(decode({ ...status, reason: "quota_exhausted" }).reason).toBe("quota_exhausted");
});
