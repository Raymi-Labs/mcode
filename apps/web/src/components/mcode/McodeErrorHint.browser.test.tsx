import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MCODE_IDLE_RUNTIME, type McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { ChatBannerLane } from "../chat/ChatBannerLane";
import { ThreadErrorBanner } from "../chat/ThreadErrorBanner";

const environmentId = EnvironmentId.make("mcode-hint-test");
const status: McodePlatformStatus = {
  runtime: MCODE_IDLE_RUNTIME,
  connected: true,
  requiresTwoFactor: false,
  baseUrl: "",
  websiteUrl: "",
  topupUrl: "https://example.com/topup",
  userId: "123",
  username: "sample",
  displayName: null,
  balanceDisplay: { amount: 0, symbol: "$", rawQuota: 0 },
  sharedTokenStatus: { state: "ready", tokenId: 1, primaryGroup: null, routedGroups: [] },
  groups: [],
  models: [],
  imageGenerationModels: [],
  gatewayMode: "sidecar",
  routePreference: "auto",
  lastSyncedAt: null,
};

const signedOut: McodePlatformStatus = { ...status, connected: false, userId: null };

function setup(account: McodePlatformStatus = status) {
  const registry = AtomRegistry.make();
  vi.spyOn(mcode.refresh, "permissionAtom").mockReturnValue(Atom.make(true));
  registry.mount(mcode.statusAtom(environmentId));
  registry.set(mcode.statusAtom(environmentId), account);
  const refresh = vi.spyOn(mcode.refresh, "run").mockReturnValue(Effect.succeed(status));
  const banner = (error: string, instanceId = ProviderInstanceId.make("meta-codex")) => (
    <RegistryContext.Provider value={registry}>
      <ThreadErrorBanner error={error} environmentId={environmentId} instanceId={instanceId} />
    </RegistryContext.Provider>
  );
  // The chat lane as ChatView mounts it: the status banner hidden, the thread's own provider passed on.
  const lane = (error: string, instanceId: ProviderInstanceId) => (
    <RegistryContext.Provider value={registry}>
      <ChatBannerLane
        environmentId={environmentId}
        providerStatus={null}
        providerStatusDismissalKey={null}
        onOpenProviderSetup={() => {}}
        threadId={ThreadId.make("thread-hint")}
        threadError={error}
        threadErrorClass={null}
        threadErrorCode={null}
        threadErrorBannerKey={null}
        threadErrorInstanceId={instanceId}
        setThreadError={() => {}}
        setThreadErrorBannerDismissTick={() => {}}
      />
    </RegistryContext.Provider>
  );
  return {
    [Symbol.dispose]() {
      vi.restoreAllMocks();
      registry.dispose();
    },
    refresh,
    banner,
    lane,
  };
}

it("offers a balance refresh and top-up for an exhausted Mcode balance and refreshes only once", async () => {
  using fixture = setup();
  const opened = vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  const error = "403 Forbidden: 用户额度不足, 剩余额度: $0.00 (request a1)";
  await using screen = await render(fixture.banner(error));
  await expect.element(screen.getByText(/Mcode balance is too low/)).toBeVisible();
  expect(fixture.refresh).toHaveBeenCalledTimes(1);
  await screen.rerender(fixture.banner(error));
  await screen.unmount();
  await using again = await render(fixture.banner(error));
  await expect.element(again.getByText(/Mcode balance is too low/)).toBeVisible();
  expect(fixture.refresh).toHaveBeenCalledTimes(1);
  await again.getByRole("button", { name: "Refresh balance" }).click();
  expect(fixture.refresh).toHaveBeenCalledTimes(2);
  await again.getByRole("button", { name: "Top up" }).click();
  expect(opened).toHaveBeenCalledWith(status.topupUrl);
});

it("explains a direct OpenAI 401 and a missing CLI without refreshing the balance", async () => {
  using fixture = setup();
  await using screen = await render(
    fixture.banner(
      'unexpected status 401 Unauthorized: {"error":{"code":"invalid_api_key"}}, url: https://api.openai.com/v1/responses',
    ),
  );
  await expect
    .element(screen.getByText(/went straight to the official OpenAI API.*OPENAI_API_KEY/))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open Mcode settings" })).toBeVisible();
  await screen.rerender(fixture.banner("Codex CLI (`codex`) was not found on PATH."));
  await expect.element(screen.getByText(/not installed or is not on PATH/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Go to install" })).toBeVisible();
  expect(fixture.refresh).not.toHaveBeenCalled();
});

it("adds nothing to an unrelated error", async () => {
  using fixture = setup();
  await using screen = await render(fixture.banner("Turn failed"));
  await expect.element(screen.getByText("Turn failed")).toBeVisible();
  expect(screen.getByRole("button", { name: "Go to install" }).elements()).toHaveLength(0);
  expect(fixture.refresh).not.toHaveBeenCalled();
});

it("sends a native Codex thread's missing CLI to its provider settings with no status banner shown", async () => {
  using fixture = setup();
  const codex = ProviderInstanceId.make("codex");
  await using screen = await render(
    fixture.lane("Codex CLI (`codex`) was not found on PATH.", codex),
  );
  await screen.getByRole("button", { name: "Go to install" }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/providers",
      search: { environmentId, instanceId: codex },
    }),
  );
});

it("opens Mcode settings on the failing environment", async () => {
  using fixture = setup();
  await using screen = await render(fixture.banner("Codex CLI (`codex`) was not found on PATH."));
  await screen.getByRole("button", { name: "Go to install" }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/mcode",
      search: { machine: environmentId },
    }),
  );
  await screen.rerender(
    fixture.banner(
      'unexpected status 401 Unauthorized: {"error":{"code":"invalid_api_key"}}, url: https://api.openai.com/v1/responses',
    ),
  );
  await screen.getByRole("button", { name: "Open Mcode settings" }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/mcode",
      search: { machine: environmentId },
    }),
  );
});

it("leaves a native provider's quota error alone while no Mcode account is signed in", async () => {
  using fixture = setup(signedOut);
  const error = "403 Forbidden: 用户额度不足 (request native-1)";
  await using screen = await render(fixture.lane(error, ProviderInstanceId.make("codex")));
  await expect.element(screen.getByText(/用户额度不足/)).toBeVisible();
  expect(screen.getByText(/Mcode balance is too low/).elements()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Refresh balance" }).elements()).toHaveLength(0);
  expect(fixture.refresh).not.toHaveBeenCalled();
});
