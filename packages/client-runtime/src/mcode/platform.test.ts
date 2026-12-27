import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MCODE_IDLE_RUNTIME, type McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { vi } from "vite-plus/test";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { BearerConnectionTarget } from "../connection/model.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createMcodePlatform } from "./platform.ts";

const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState>>(AsyncResult.initial()),
);
vi.mock("../state/session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));

it.effect(
  "publishes completed login in its owning environment before refreshing providers and checks grants again on logout",
  () =>
    Effect.gen(function* () {
      const id = EnvironmentId.make("test");
      const status: McodePlatformStatus = {
        connected: true,
        requiresTwoFactor: false,
        baseUrl: "",
        websiteUrl: "",
        topupUrl: "",
        userId: "5",
        username: "sample",
        displayName: null,
        balanceDisplay: null,
        sharedTokenStatus: { state: "ready", tokenId: 1, primaryGroup: null, routedGroups: [] },
        groups: [],
        models: [],
        imageGenerationModels: [],
        gatewayMode: "direct",
        routePreference: "auto",
        lastSyncedAt: null,
        runtime: MCODE_IDLE_RUNTIME,
      };
      const poll = vi
        .fn()
        .mockReturnValueOnce(Effect.succeed({ state: "pending" }))
        .mockReturnValueOnce(Effect.succeed({ state: "completed" }));
      const logout = vi.fn();
      const client = {
        [WS_METHODS.mcodePlatformPollBrowserLogin]: poll,
        [WS_METHODS.mcodePlatformGetStatus]: () => Effect.succeed(status),
        [WS_METHODS.mcodePlatformLogout]: logout,
      };
      const supervisor = {
        target: new BearerConnectionTarget({
          environmentId: id,
          label: "Test",
          connectionId: "test",
        }),
        session: yield* SubscriptionRef.make(Option.some({ client } as unknown as RpcSession)),
      } as EnvironmentSupervisor["Service"];
      const runtime = Atom.runtime(
        Layer.succeed(EnvironmentRegistry, {
          run: (_id, effect) => Effect.provideService(effect, EnvironmentSupervisor, supervisor),
        } as EnvironmentRegistry["Service"]),
      );
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
      const refresh = vi.fn((_: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
        Effect.sync(() => {
          expect(environmentId).toBe(id);
          expect(registry.get(platform.statusAtom(id))).toEqual(status);
        }),
      );
      const platform = createMcodePlatform(runtime, refresh);
      registry.mount(platform.statusAtom(id));
      registry.mount(sessions(id));
      const grant = (manage: boolean) =>
        registry.set(
          sessions(id),
          AsyncResult.success({
            authenticated: true,
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "test",
            },
            scopes: [AuthOrchestrationReadScope, ...(manage ? [AuthProvidersManageScope] : [])],
            permissions: [
              AuthOrchestrationReadScope,
              ...(manage ? [AuthProvidersManageScope] : []),
            ],
          }),
        );
      grant(true);
      const target = { environmentId: id, input: { attemptId: "a" } };
      yield* platform.pollBrowserLogin.run(registry, target);
      expect(refresh).not.toHaveBeenCalled();
      yield* platform.pollBrowserLogin.run(registry, target);
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(registry.get(platform.statusAtom(EnvironmentId.make("other")))).toBeNull();
      grant(false);
      expect(registry.get(platform.logout.permissionAtom(id))).toBe(false);
      yield* Effect.flip(platform.logout.run(registry, { environmentId: id, input: {} }));
      expect(logout).not.toHaveBeenCalled();
    }),
);
