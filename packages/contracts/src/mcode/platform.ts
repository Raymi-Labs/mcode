import * as Effect from "effect/Effect";
import * as S from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { EnvironmentAuthorizationError } from "../auth.ts";
const strings = S.Array(S.String);
const nullable = S.NullOr(S.String);
const BrowserProvider = S.Literals(["github", "google"]);
const gatewayMode = S.Literals(["sidecar", "direct"]);
const routePreference = S.Literals(["auto", "meta-api.com", "meta-api.vip", "nan.meta-api.vip"]);
const preferences = {
  selectedFilterGroup: S.optionalKey(nullable),
  gatewayMode: S.optionalKey(gatewayMode),
  routePreference: S.optionalKey(routePreference),
};
export const McodeRuntimeStatus = S.Struct({
  effectiveGatewayMode: gatewayMode,
  sidecarBinaryAvailable: S.Boolean,
  sidecarHealthy: S.Boolean,
  gatewayEndpoint: nullable,
  activeRoute: nullable,
  managedInstances: S.Struct({
    claudeInstanceId: nullable,
    codexInstanceId: nullable,
    claudeCliInstalled: S.Boolean,
    codexCliInstalled: S.Boolean,
  }),
});
export type McodeRuntimeStatus = typeof McodeRuntimeStatus.Type;
export const MCODE_IDLE_RUNTIME: McodeRuntimeStatus = {
  effectiveGatewayMode: "direct",
  sidecarBinaryAvailable: false,
  sidecarHealthy: false,
  gatewayEndpoint: null,
  activeRoute: null,
  managedInstances: {
    claudeInstanceId: null,
    codexInstanceId: null,
    claudeCliInstalled: false,
    codexCliInstalled: false,
  },
};
export const McodeSharedTokenStatus = S.Struct({
  state: S.Literals(["ready", "missing", "invalid"]),
  reason: S.optionalKey(
    S.NullOr(
      S.Literals([
        "disabled",
        "expired",
        "quota_exhausted",
        "invalid_routing",
        "deleted",
        "unknown_status",
        "key_unavailable",
      ]),
    ),
  ),
  tokenId: S.NullOr(S.Int),
  primaryGroup: nullable,
  routedGroups: strings,
});
export type McodeSharedTokenStatus = typeof McodeSharedTokenStatus.Type;
export const McodePlatformStatus = S.Struct({
  connected: S.Boolean,
  requiresTwoFactor: S.Boolean,
  baseUrl: S.String,
  websiteUrl: S.String,
  topupUrl: S.String,
  userId: nullable,
  username: nullable,
  displayName: nullable,
  balanceDisplay: S.NullOr(S.Struct({ amount: S.Finite, symbol: S.String, rawQuota: S.Finite })),
  sharedTokenStatus: McodeSharedTokenStatus,
  groups: S.Array(
    S.Struct({ id: S.String, name: S.String, description: S.String, ratio: S.NullOr(S.Finite) }),
  ),
  selectedFilterGroup: preferences.selectedFilterGroup,
  models: S.Array(
    S.Struct({
      id: S.String,
      vendorId: S.String,
      vendorName: S.String,
      apiFormat: S.Literals(["anthropic", "openai_responses", "openai_chat"]),
      recommendedDriver: S.Literals(["claude", "codex"]),
      supportsImageInput: S.Boolean,
      reasoningProfile: S.NullOr(S.Struct({ supportedLevels: strings, defaultLevel: nullable })),
      groups: strings,
      serviceTiers: S.optionalKey(strings),
    }),
  ),
  imageGenerationModels: strings,
  gatewayMode,
  routePreference,
  lastSyncedAt: nullable,
  runtime: McodeRuntimeStatus.pipe(S.withDecodingDefault(Effect.succeed(MCODE_IDLE_RUNTIME))),
});
export type McodePlatformStatus = typeof McodePlatformStatus.Type;
export const McodePlatformBillingSummary = S.Struct({
  accountId: S.String,
  amount: nullable,
  symbol: nullable,
  requests: S.NullOr(S.Int),
  tokens: S.NullOr(S.Int),
  periodStart: S.Int,
  periodEnd: S.Int,
  fetchedAt: S.Int,
});
export type McodePlatformBillingSummary = typeof McodePlatformBillingSummary.Type;
export class McodePlatformError extends S.TaggedError<McodePlatformError>()("McodePlatformError", {
  message: S.String,
  reason: S.optionalKey(S.Literal("unauthenticated")),
}) {}
const error = S.Union([McodePlatformError, EnvironmentAuthorizationError]);
export const mcodeMethods = {
  mcodePlatformGetBillingSummary: "mcode.platform.getBillingSummary",
  mcodePlatformGetStatus: "mcode.platform.getStatus",
  mcodePlatformLoginPassword: "mcode.platform.loginPassword",
  mcodePlatformVerifyTwoFactor: "mcode.platform.verifyTwoFactor",
  mcodePlatformGetBrowserAuthProviders: "mcode.platform.getBrowserAuthProviders",
  mcodePlatformStartBrowserLogin: "mcode.platform.startBrowserLogin",
  mcodePlatformPollBrowserLogin: "mcode.platform.pollBrowserLogin",
  mcodePlatformCancelBrowserLogin: "mcode.platform.cancelBrowserLogin",
  mcodePlatformRefresh: "mcode.platform.refresh",
  mcodePlatformRepairToken: "mcode.platform.repairToken",
  mcodePlatformUpdatePreferences: "mcode.platform.updatePreferences",
  mcodePlatformLogout: "mcode.platform.logout",
} as const;
export const mcodeRpcs = [
  Rpc.make(mcodeMethods.mcodePlatformGetBillingSummary, {
    payload: { startTimestamp: S.Int, endTimestamp: S.Int },
    success: McodePlatformBillingSummary,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformGetStatus, {
    payload: {},
    success: McodePlatformStatus,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformLoginPassword, {
    payload: { username: S.NonEmptyString, password: S.NonEmptyString },
    success: McodePlatformStatus,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformVerifyTwoFactor, {
    payload: { code: S.NonEmptyString },
    success: McodePlatformStatus,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformGetBrowserAuthProviders, {
    payload: {},
    success: S.Array(BrowserProvider),
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformStartBrowserLogin, {
    payload: { provider: BrowserProvider },
    success: S.Struct({
      attemptId: S.String,
      displayCode: S.String,
      authorizationUrl: S.String,
      expiresIn: S.Number,
    }),
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformPollBrowserLogin, {
    payload: { attemptId: S.String },
    success: S.Struct({
      state: S.Literals(["pending", "completed", "expired"]),
      status: S.optionalKey(McodePlatformStatus),
    }),
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformCancelBrowserLogin, {
    payload: { attemptId: S.optionalKey(S.String) },
    success: S.Void,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformRefresh, {
    payload: { forcePricing: S.optionalKey(S.Boolean) },
    success: McodePlatformStatus,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformRepairToken, {
    payload: {},
    success: McodePlatformStatus,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformUpdatePreferences, {
    payload: { ...preferences },
    success: McodePlatformStatus,
    error,
  }),
  Rpc.make(mcodeMethods.mcodePlatformLogout, { payload: {}, success: McodePlatformStatus, error }),
] as const;
