import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { page } from "vite-plus/test/browser";
import { McodeSidebarAccountCard } from "./McodeSidebarAccountCard";
import { McodePlatformBillingSection } from "./McodePlatformBillingSection";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  McodePlatformError,
  EnvironmentId,
  MCODE_IDLE_RUNTIME,
  type McodePlatformStatus,
} from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { McodeSettingsPanel } from "./McodeSettingsPanel";

const environmentId = EnvironmentId.make("mcode-test");
const signedOut: McodePlatformStatus = {
  runtime: MCODE_IDLE_RUNTIME,
  connected: false,
  requiresTwoFactor: false,
  baseUrl: "",
  websiteUrl: "",
  topupUrl: "",
  userId: null,
  username: null,
  displayName: null,
  balanceDisplay: null,
  sharedTokenStatus: { state: "missing", tokenId: null, primaryGroup: null, routedGroups: [] },
  groups: [],
  models: [],
  imageGenerationModels: [],
  gatewayMode: "sidecar",
  routePreference: "auto",
  lastSyncedAt: null,
};
const connected = {
  ...signedOut,
  connected: true,
  userId: "123",
  topupUrl: "https://example.com/topup",
  groups: [{ id: "basic", name: "Basic", description: "", ratio: 0.38 }],
  displayName: "Test account",
  balanceDisplay: { amount: 12, symbol: "$", rawQuota: 12 },
};

function setup() {
  const registry = AtomRegistry.make();
  const allowed = Atom.make(true);
  for (const command of [
    mcode.getBillingSummary,
    mcode.getStatus,
    mcode.loginPassword,
    mcode.logout,
    mcode.refresh,
    mcode.updatePreferences,
  ])
    vi.spyOn(command, "permissionAtom").mockReturnValue(allowed);
  const apply = (status: McodePlatformStatus) =>
    Effect.sync(() => {
      registry.set(mcode.statusAtom(environmentId), status);
      return status;
    });
  vi.spyOn(mcode.getStatus, "run").mockImplementation(() => apply(signedOut));
  vi.spyOn(mcode.getBrowserAuthProviders, "run").mockReturnValue(
    Effect.succeed(["github", "google"]),
  );
  return {
    [Symbol.dispose]() {
      vi.restoreAllMocks();
      registry.dispose();
    },
    registry,
    apply,
    ui: (
      <RegistryContext.Provider value={registry}>
        <McodeSettingsPanel environmentId={environmentId} />
      </RegistryContext.Provider>
    ),
  };
}

it("signs in with a password and second factor, repairs the token, changes routing and signs out", async () => {
  using fixture = setup();
  const { ui, apply, registry } = fixture;
  const login = vi
    .spyOn(mcode.loginPassword, "run")
    .mockImplementation(() => apply({ ...signedOut, requiresTwoFactor: true }));
  const verify = vi.spyOn(mcode.verifyTwoFactor, "run").mockImplementation(() => apply(connected));
  vi.spyOn(mcode.repairToken, "run").mockImplementation(() =>
    apply({ ...connected, sharedTokenStatus: { ...connected.sharedTokenStatus, state: "ready" } }),
  );
  const refresh = vi.spyOn(mcode.refresh, "run").mockImplementation(() => apply(connected));
  vi.spyOn(mcode.updatePreferences, "run").mockImplementation((_, target) =>
    apply({ ...registry.get(mcode.statusAtom(environmentId))!, ...target.input }),
  );
  vi.spyOn(mcode.logout, "run").mockImplementation(() => apply(signedOut));
  await using screen = await render(ui);
  await screen.getByLabelText("Username").fill("sample");
  await screen.getByLabelText("Password", { exact: true }).fill("sample-password");
  await screen.getByRole("button", { name: "Show password" }).click();
  await expect
    .element(screen.getByLabelText("Password", { exact: true }))
    .toHaveAttribute("type", "text");
  await screen.getByRole("button", { name: "Sign in", exact: true }).click();
  expect(login).toHaveBeenCalledWith(registry, {
    environmentId,
    input: { username: "sample", password: "sample-password" },
  });
  await screen.getByLabelText("Two-factor code").fill("123456");
  await screen.getByRole("button", { name: "Verify code" }).click();
  expect(verify).toHaveBeenCalledWith(registry, { environmentId, input: { code: "123456" } });
  await expect.element(screen.getByText("Test account")).toBeVisible();
  await expect
    .element(screen.getByText("Balance", { exact: false }))
    .toHaveTextContent("Balance $12");
  await expect
    .element(screen.getByRole("button", { name: "Open provider setup" }).first())
    .toBeVisible();
  await screen.getByRole("button", { name: "Repair token" }).click();
  await expect.element(screen.getByText(/Unified token/)).toHaveTextContent("Unified token Ready");
  await screen.getByRole("button", { name: "Refresh model catalog" }).click();
  expect(refresh).toHaveBeenCalledWith(registry, { environmentId, input: { forcePricing: true } });
  const filter = screen.getByRole("combobox", { name: "Catalog group filter" });
  await filter.selectOptions("basic");
  expect(registry.get(mcode.statusAtom(environmentId))?.selectedFilterGroup).toBe("basic");
  for (const name of ["Direct", "meta-api.vip"]) {
    const choice = screen.getByRole("button", { name, exact: true });
    await choice.click();
    await expect.element(choice).toHaveAttribute("aria-pressed", "true");
  }
  await screen.getByRole("button", { name: "Sign out" }).click();
  await expect.element(screen.getByLabelText("Username")).toBeVisible();
});

it("opens browser authorization, shows its code and polls until connected", async () => {
  using fixture = setup();
  const { ui, apply, registry } = fixture;
  const opened = vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  const attempt = {
    attemptId: "attempt",
    displayCode: "A1B2",
    authorizationUrl: "https://example.com/authorize",
    expiresIn: 300,
  };
  vi.spyOn(mcode.startBrowserLogin, "run").mockReturnValue(Effect.succeed(attempt));
  const poll = vi
    .spyOn(mcode.pollBrowserLogin, "run")
    .mockReturnValueOnce(Effect.succeed({ state: "pending" }))
    .mockImplementation(() =>
      apply(connected).pipe(Effect.as({ state: "completed", status: connected })),
    );
  await using screen = await render(ui);
  using _timers = fakeTimers();
  await screen.getByRole("button", { name: "Sign in with Google" }).click();
  await expect.element(screen.getByText("A1B2")).toBeVisible();
  expect(opened).toHaveBeenCalledWith(attempt.authorizationUrl);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(poll).toHaveBeenCalledWith(registry, { environmentId, input: { attemptId: "attempt" } });
  await act(() => vi.advanceTimersByTimeAsync(3000));
  await expect.element(screen.getByText("Test account")).toBeVisible();
});

it("cancels a browser attempt and offers another login when a later code expires", async () => {
  using fixture = setup();
  const { ui, registry } = fixture;
  vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  vi.spyOn(mcode.startBrowserLogin, "run").mockReturnValue(
    Effect.succeed({
      attemptId: "attempt",
      displayCode: "B3C4",
      authorizationUrl: "https://example.com/login",
      expiresIn: 300,
    }),
  );
  const cancel = vi.spyOn(mcode.cancelBrowserLogin, "run").mockReturnValue(Effect.void);
  const poll = vi
    .spyOn(mcode.pollBrowserLogin, "run")
    .mockReturnValue(Effect.succeed({ state: "expired" }));
  await using screen = await render(ui);
  using _timers = fakeTimers();
  const signIn = screen.getByRole("button", { name: "Sign in with GitHub" });
  await signIn.click();
  await screen.getByRole("button", { name: "Cancel" }).click();
  expect(cancel).toHaveBeenCalledWith(registry, { environmentId, input: { attemptId: "attempt" } });
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(poll).not.toHaveBeenCalled();
  await signIn.click();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Browser sign-in expired. Try again.");
  await expect.element(signIn).toBeVisible();
});

it("refreshes the account balance once on returning from top-up", async () => {
  using fixture = setup();
  const { registry, apply } = fixture;
  vi.spyOn(mcode.getStatus, "run").mockImplementation(() => apply(connected));
  const opened = vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  const refresh = vi.spyOn(mcode.refresh, "run").mockImplementation(() => apply(connected));
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <McodeSidebarAccountCard environmentId={environmentId} />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("$12")).toBeVisible();
  await screen.getByRole("button", { name: "Refresh balance" }).click();
  await screen.getByRole("button", { name: "Top up" }).click();
  expect(opened).toHaveBeenCalledWith(connected.topupUrl);
  await act(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(refresh).toHaveBeenCalledTimes(2);
  await act(() =>
    registry.set(mcode.statusAtom(environmentId), { ...connected, balanceDisplay: null }),
  );
  await expect.element(screen.getByText("Unknown")).toBeVisible();
});

it("clamps settlement to 30 days and clears stale charges after authentication fails", async () => {
  using fixture = setup();
  const { registry } = fixture;
  registry.set(mcode.statusAtom(environmentId), connected);
  const summary = vi.spyOn(mcode.getBillingSummary, "run").mockImplementation((_, { input }) =>
    Effect.succeed({
      accountId: "123",
      amount: "-0.00000001",
      symbol: "$",
      requests: 17,
      tokens: 100,
      periodStart: input.startTimestamp,
      periodEnd: input.endTimestamp,
      fetchedAt: input.endTimestamp,
    }),
  );
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <McodePlatformBillingSection environmentId={environmentId} days={90} />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("$-0.00000001")).toBeVisible();
  await expect.element(screen.getByText("Platform settlement covers up to 30 days")).toBeVisible();
  const range = summary.mock.calls[0]![1].input;
  expect(range.endTimestamp - range.startTimestamp).toBe(30 * 86400);
  summary.mockReturnValue(Effect.fail(new McodePlatformError({ message: "Unavailable" })));
  await screen.getByRole("button", { name: "Refresh settlement" }).click();
  await expect.element(screen.getByText(/Showing the last reading/)).toBeVisible();
  await expect.element(screen.getByText("$-0.00000001")).toBeVisible();
  summary.mockReturnValue(
    Effect.fail(new McodePlatformError({ reason: "unauthenticated", message: "Sign in" })),
  );
  await screen.getByRole("button", { name: "Refresh settlement" }).click();
  await expect.element(screen.getByText("Settlement unavailable.")).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/\$|Settled amount/);
});

it("changes and clears the catalog group from the managed model picker", async () => {
  using fixture = setup();
  const { registry, apply } = fixture;
  registry.set(mcode.statusAtom(environmentId), connected);
  vi.spyOn(mcode.getStatus, "run").mockImplementation(() => apply(connected));
  vi.spyOn(mcode.updatePreferences, "run").mockImplementation((_, { input }) =>
    apply({ ...connected, ...input }),
  );
  const instanceId = ProviderInstanceId.make("meta-codex");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={instanceId}
        model="gpt-5"
        triggerAriaLabel="Choose model"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={new Map([[instanceId, [{ slug: "gpt-5", name: "GPT-5" }]]])}
        onInstanceModelChange={() => {}}
      />
    </RegistryContext.Provider>,
  );
  await screen.getByRole("button", { name: "Choose model" }).click();
  const filter = page.getByRole("combobox", { name: "Catalog group filter" });
  await filter.selectOptions("basic");
  expect(registry.get(mcode.statusAtom(environmentId))?.selectedFilterGroup).toBe("basic");
  expect(filter.element().textContent?.replace(/\p{Cf}/gu, "")).toContain("0.38× · 62% lower");
  await filter.selectOptions("");
  expect(registry.get(mcode.statusAtom(environmentId))?.selectedFilterGroup).toBeNull();
});
