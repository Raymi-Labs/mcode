import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MCODE_IDLE_RUNTIME, type McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInstallState } from "@t3tools/contracts/providerSetup";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { McodeAuthCard } from "./McodeAuthCard";

const environmentId = EnvironmentId.make("mcode-card-test");
const claudeId = ProviderInstanceId.make("meta-claude");
const codexId = ProviderInstanceId.make("meta-codex");

const connected: McodePlatformStatus = {
  runtime: {
    ...MCODE_IDLE_RUNTIME,
    managedInstances: {
      claudeInstanceId: claudeId,
      codexInstanceId: codexId,
      claudeCliInstalled: false,
      codexCliInstalled: false,
    },
  },
  connected: true,
  requiresTwoFactor: false,
  baseUrl: "https://example.com",
  websiteUrl: "https://example.com/console",
  topupUrl: "https://example.com/topup",
  userId: "123",
  username: "sample",
  displayName: "Test account",
  balanceDisplay: { amount: 12, symbol: "$", rawQuota: 12 },
  sharedTokenStatus: {
    state: "invalid",
    reason: "invalid_routing",
    tokenId: 7,
    primaryGroup: null,
    routedGroups: [],
  },
  groups: [],
  models: [],
  imageGenerationModels: [],
  gatewayMode: "sidecar",
  routePreference: "auto",
  lastSyncedAt: null,
};

function installState(patch: Partial<ProviderInstallState> = {}): ProviderInstallState {
  return {
    driver: ProviderDriverKind.make("codex"),
    operationId: null,
    phase: "idle",
    downloadedBytes: 0,
    totalBytes: 100_000_000,
    version: "1.0.0",
    installedVersion: null,
    canRemove: false,
    message: null,
    ...patch,
  };
}

// A host session that grants provider management or only reads.
const sessionState = (canManageProviders: boolean) =>
  AsyncResult.success({
    authenticated: true,
    permissions: canManageProviders ? [AuthProvidersManageScope] : [],
  } as never);

function setup(status: McodePlatformStatus = connected) {
  const registry = AtomRegistry.make();
  const session = Atom.make(sessionState(true));
  vi.spyOn(environmentSession, "sessionStateAtom").mockReturnValue(session as never);
  const allowed = Atom.make(true);
  for (const command of [mcode.getStatus, mcode.refresh, mcode.repairToken, mcode.logout])
    vi.spyOn(command, "permissionAtom").mockReturnValue(allowed);
  // Keep the account alive while GT loads a locale before the first render.
  registry.mount(mcode.statusAtom(environmentId));
  registry.set(mcode.statusAtom(environmentId), status);
  type InstallResult = AsyncResult.AsyncResult<ProviderInstallState, unknown>;
  const installs = new Map<string, Atom.Writable<InstallResult>>();
  const installAtom = (instanceId: string) => {
    let atom = installs.get(instanceId);
    if (!atom) {
      atom = Atom.make<InstallResult>(AsyncResult.success(installState()));
      installs.set(instanceId, atom);
    }
    return atom;
  };
  const publish = (instanceId: string, state: ProviderInstallState) =>
    act(() => registry.set(installAtom(instanceId), AsyncResult.success(state)));
  vi.spyOn(serverEnvironment, "providerInstallState").mockImplementation(((target: {
    input: { instanceId: string };
  }) => installAtom(target.input.instanceId)) as never);
  const start = vi
    .spyOn(serverEnvironment.startProviderInstall, "run")
    .mockImplementation((_registry, { input }) => {
      const started = installState({
        operationId: "op-1" as never,
        phase: "downloading",
        downloadedBytes: 25_000_000,
      });
      registry.set(installAtom(input.instanceId), AsyncResult.success(started));
      return Effect.succeed(started) as never;
    });
  const cancel = vi
    .spyOn(serverEnvironment.cancelProviderInstall, "run")
    .mockImplementation((_registry, { input }) => {
      const cancelled = installState({ operationId: input.operationId, phase: "cancelled" });
      registry.set(installAtom(input.instanceId), AsyncResult.success(cancelled));
      return Effect.succeed(cancelled) as never;
    });
  const getStatus = vi
    .spyOn(mcode.getStatus, "run")
    .mockImplementation(() => Effect.succeed(registry.get(mcode.statusAtom(environmentId))!));
  return {
    [Symbol.dispose]() {
      vi.restoreAllMocks();
      registry.dispose();
    },
    registry,
    installAtom,
    setCanManageProviders: (allowed: boolean) => registry.set(session, sessionState(allowed)),
    publish,
    start,
    cancel,
    getStatus,
    ui: (
      <RegistryContext.Provider value={registry}>
        <McodeAuthCard environmentId={environmentId} />
      </RegistryContext.Provider>
    ),
  };
}

it("shows the account id and explains an invalid token with a console shortcut", async () => {
  using fixture = setup();
  const opened = vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  await using screen = await render(fixture.ui);
  await expect.element(screen.getByText("Test account")).toBeVisible();
  await expect.element(screen.getByText("ID: 123")).toBeVisible();
  await expect
    .element(screen.getByText(/group routing is invalid\. Delete this token/))
    .toBeVisible();
  await screen.getByRole("button", { name: "Open website console" }).click();
  expect(opened).toHaveBeenCalledWith(connected.websiteUrl);
  await expect.element(screen.getByRole("button", { name: "Repair token" })).toBeVisible();
});

it("tells a deleted token apart and hides the console shortcut for a missing token", async () => {
  using fixture = setup({
    ...connected,
    sharedTokenStatus: { ...connected.sharedTokenStatus, state: "missing", reason: "deleted" },
  });
  await using screen = await render(fixture.ui);
  await expect
    .element(screen.getByText(/deleted on the platform\. Select Repair token to recreate it/))
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Open website console" }).elements()).toHaveLength(0);
});

it("installs an engine in place, shows download progress, cancels, retries and reloads the account", async () => {
  using fixture = setup();
  await using screen = await render(fixture.ui);
  const installButtons = screen.getByRole("button", { name: "One-click install" });
  await expect.element(installButtons.first()).toBeVisible();
  expect(installButtons.elements()).toHaveLength(2);

  await installButtons.first().click();
  expect(fixture.start).toHaveBeenCalledWith(fixture.registry, {
    environmentId,
    input: { instanceId: claudeId },
  });
  await expect.element(screen.getByText("Downloading 25.0 MB of 100.0 MB.")).toBeVisible();
  const progress = screen.getByRole("progressbar", { name: "Claude Code download" });
  await expect.element(progress).toHaveAttribute("value", "25000000");
  await expect.element(screen.getByText("Installing")).toBeVisible();

  await screen.getByRole("button", { name: "Cancel installation" }).click();
  expect(fixture.cancel).toHaveBeenCalledWith(fixture.registry, {
    environmentId,
    input: { instanceId: claudeId, operationId: "op-1" },
  });
  await expect.element(screen.getByRole("button", { name: "Retry installation" })).toBeVisible();

  await fixture.publish(
    claudeId,
    installState({ operationId: "op-2" as never, phase: "extracting" }),
  );
  await expect.element(screen.getByText("Extracting Claude Code.")).toBeVisible();
  expect(fixture.getStatus).not.toHaveBeenCalled();
  await fixture.publish(
    claudeId,
    installState({ operationId: "op-2" as never, phase: "succeeded", installedVersion: "1.0.0" }),
  );
  await expect.element(screen.getByText("The managed CLI is installed.")).toBeVisible();
  expect(fixture.getStatus).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "One-click install" }).elements()).toHaveLength(1);
  await expect
    .element(screen.getByRole("button", { name: "View provider settings" }).first())
    .toBeVisible();
});

it("shows a readable install failure with a retry", async () => {
  using fixture = setup();
  await using screen = await render(fixture.ui);
  await fixture.publish(
    codexId,
    installState({ operationId: "op-9" as never, phase: "failed", message: "Checksum mismatch." }),
  );
  await expect.element(screen.getByText("Installation failed.")).toBeVisible();
  await expect.element(screen.getByText("Checksum mismatch.")).toBeVisible();
  await screen.getByRole("button", { name: "Retry installation" }).click();
  expect(fixture.start).toHaveBeenCalledWith(fixture.registry, {
    environmentId,
    input: { instanceId: codexId },
  });
});

it("keeps install and cancel disabled for a session that cannot manage providers", async () => {
  using fixture = setup();
  fixture.setCanManageProviders(false);
  await using screen = await render(fixture.ui);
  const installButtons = screen.getByRole("button", { name: "One-click install" });
  await expect.element(installButtons.first()).toBeDisabled();
  await expect.element(installButtons.last()).toBeDisabled();
  await fixture.publish(
    claudeId,
    installState({ operationId: "op-3" as never, phase: "downloading", downloadedBytes: 1 }),
  );
  await expect.element(screen.getByRole("button", { name: "Cancel installation" })).toBeDisabled();
  expect(fixture.start).not.toHaveBeenCalled();
  expect(fixture.cancel).not.toHaveBeenCalled();
});

it("keeps install disabled while the install state cannot be read and offers a status retry", async () => {
  using fixture = setup();
  await using screen = await render(fixture.ui);
  await act(() =>
    fixture.registry.set(
      fixture.installAtom(codexId),
      AsyncResult.failure(Cause.fail(new Error("Install status unavailable."))),
    ),
  );
  await expect.element(screen.getByRole("button", { name: "Retry setup status" })).toBeVisible();
  const installButtons = screen.getByRole("button", { name: "One-click install" });
  await expect.element(installButtons.last()).toBeDisabled();
  await expect.element(installButtons.first()).toBeEnabled();
  await fixture.publish(codexId, installState());
  await expect.element(installButtons.last()).toBeEnabled();
  expect(screen.getByRole("button", { name: "Retry setup status" }).elements()).toHaveLength(0);
  expect(fixture.start).not.toHaveBeenCalled();
});

it("reloads the account when an install succeeds before any progress is reported", async () => {
  using fixture = setup();
  fixture.start.mockImplementation((_registry, { input }) => {
    const done = installState({
      operationId: "op-fast" as never,
      phase: "succeeded",
      installedVersion: "1.0.0",
    });
    // The subscription delivers the finished state before the start command returns.
    fixture.registry.set(fixture.installAtom(input.instanceId), AsyncResult.success(done));
    return Effect.succeed(done) as never;
  });
  await using screen = await render(fixture.ui);
  await screen.getByRole("button", { name: "One-click install" }).first().click();
  await expect.element(screen.getByText("The managed CLI is installed.")).toBeVisible();
  await vi.waitFor(() => expect(fixture.getStatus).toHaveBeenCalledTimes(1));
  await fixture.publish(
    claudeId,
    installState({
      operationId: "op-fast" as never,
      phase: "succeeded",
      installedVersion: "1.0.0",
    }),
  );
  expect(fixture.getStatus).toHaveBeenCalledTimes(1);
});

it("renders the account card in Chinese", async () => {
  using fixture = setup();
  await using screen = await render(fixture.ui, { locale: "zh" });
  await expect.element(screen.getByText("账号 ID：123")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "一键安装" }).first()).toBeVisible();
  await expect.element(screen.getByText(/统一令牌分组路由配置无效/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "打开官网控制台" })).toBeVisible();
});
