import { EnvironmentId, MCODE_IDLE_RUNTIME, type McodePlatformStatus } from "@t3tools/contracts";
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
  displayName: "Test account",
  balanceDisplay: { amount: 12, symbol: "$", rawQuota: 12 },
};

function setup() {
  const registry = AtomRegistry.make();
  const allowed = Atom.make(true);
  for (const command of [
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
