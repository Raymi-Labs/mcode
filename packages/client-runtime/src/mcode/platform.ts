import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { requestGuarded } from "../rpc/client.ts";
import { createAtomCommandScheduler, createEnvironmentRpcCommand } from "../state/runtime.ts";

export function createMcodePlatform<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  refreshProviders: (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
  ) => Effect.Effect<void>,
) {
  const statusAtom = Atom.family((_id: EnvironmentId) =>
    Atom.make<McodePlatformStatus | null>(null),
  );
  const lane = {
    scheduler: createAtomCommandScheduler(),
    concurrency: {
      mode: "serial" as const,
      key: ({ environmentId }: { environmentId: EnvironmentId }) => environmentId,
    },
  };
  const storeStatus = (
    { environmentId }: { environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
    status: McodePlatformStatus,
  ) => Effect.sync(() => registry.set(statusAtom(environmentId), status));
  const syncStatus = (
    target: { environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
    status: McodePlatformStatus,
  ) =>
    storeStatus(target, registry, status).pipe(
      Effect.andThen(() => refreshProviders(registry, target.environmentId)),
    );
  return {
    statusAtom,
    getBillingSummary: createEnvironmentRpcCommand(runtime, {
      label: WS_METHODS.mcodePlatformGetBillingSummary,
      tag: WS_METHODS.mcodePlatformGetBillingSummary,
    }),
    getStatus: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformGetStatus,
      tag: WS_METHODS.mcodePlatformGetStatus,
      onSuccess: storeStatus,
    }),
    loginPassword: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformLoginPassword,
      tag: WS_METHODS.mcodePlatformLoginPassword,
      onSuccess: syncStatus,
    }),
    verifyTwoFactor: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformVerifyTwoFactor,
      tag: WS_METHODS.mcodePlatformVerifyTwoFactor,
      onSuccess: syncStatus,
    }),
    getBrowserAuthProviders: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformGetBrowserAuthProviders,
      tag: WS_METHODS.mcodePlatformGetBrowserAuthProviders,
    }),
    startBrowserLogin: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformStartBrowserLogin,
      tag: WS_METHODS.mcodePlatformStartBrowserLogin,
    }),
    pollBrowserLogin: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformPollBrowserLogin,
      tag: WS_METHODS.mcodePlatformPollBrowserLogin,
      execute: Effect.fnUntraced(function* (input) {
        const reply = yield* requestGuarded(WS_METHODS.mcodePlatformPollBrowserLogin, input);
        if (reply.state !== "completed" || reply.status) return reply;
        return { ...reply, status: yield* requestGuarded(WS_METHODS.mcodePlatformGetStatus, {}) };
      }),
      onSuccess: (target, registry, result) =>
        result.state === "completed" && result.status
          ? syncStatus(target, registry, result.status)
          : Effect.void,
    }),
    cancelBrowserLogin: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformCancelBrowserLogin,
      tag: WS_METHODS.mcodePlatformCancelBrowserLogin,
    }),
    refresh: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformRefresh,
      tag: WS_METHODS.mcodePlatformRefresh,
      onSuccess: syncStatus,
    }),
    repairToken: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformRepairToken,
      tag: WS_METHODS.mcodePlatformRepairToken,
      onSuccess: syncStatus,
    }),
    updatePreferences: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformUpdatePreferences,
      tag: WS_METHODS.mcodePlatformUpdatePreferences,
      onSuccess: syncStatus,
    }),
    logout: createEnvironmentRpcCommand(runtime, {
      ...lane,
      label: WS_METHODS.mcodePlatformLogout,
      tag: WS_METHODS.mcodePlatformLogout,
      onSuccess: syncStatus,
    }),
  };
}
