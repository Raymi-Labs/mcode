import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MCODE_IDLE_RUNTIME, type McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import type { ReactNode } from "react";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { toastManager } from "../ui/toast";
import { McodeSidebarAccountCard } from "./McodeSidebarAccountCard";
import {
  MCODE_AUTH_DIALOG_DISMISSED_KEY,
  McodeAuthDialogHost,
  openMcodeAuthDialog,
} from "./McodeAuthDialog";

const primary = vi.hoisted(() => ({ environmentId: null as string | null }));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => primary.environmentId) as never,
}));

const environmentId = EnvironmentId.make("mcode-auth-dialog-test");
const model = {
  id: "model-1",
  vendorId: "vendor-1",
  vendorName: "Example",
  apiFormat: "openai_chat" as const,
  recommendedDriver: "codex" as const,
  supportsImageInput: false,
  reasoningProfile: null,
  groups: [],
};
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
const connected: McodePlatformStatus = {
  ...signedOut,
  connected: true,
  userId: "user-1",
  username: "sample",
  displayName: "Mcode account",
  models: [model, { ...model, id: "model-2" }],
};
const pendingTwoFactor = { ...signedOut, requiresTwoFactor: true };

function setup({ onboardingCompleted = true }: { onboardingCompleted?: boolean } = {}) {
  const registry = AtomRegistry.make();
  const allowed = Atom.make(true);
  const previousSettings = getClientSettings();
  primary.environmentId = environmentId;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: onboardingCompleted ? "2026-06-01T00:00:00.000Z" : null,
  });
  localStorage.removeItem(MCODE_AUTH_DIALOG_DISMISSED_KEY);

  const commands = [
    mcode.getStatus,
    mcode.loginPassword,
    mcode.verifyTwoFactor,
    mcode.getBrowserAuthProviders,
    mcode.startBrowserLogin,
    mcode.pollBrowserLogin,
    mcode.cancelBrowserLogin,
    mcode.logout,
    mcode.repairToken,
    mcode.refresh,
    mcode.updatePreferences,
  ];
  for (const command of commands) vi.spyOn(command, "permissionAtom").mockReturnValue(allowed);

  const apply = (status: McodePlatformStatus, targetEnvironmentId = environmentId) =>
    Effect.sync(() => {
      registry.set(mcode.statusAtom(targetEnvironmentId), status);
      return status;
    });
  vi.spyOn(mcode.getStatus, "run").mockImplementation((_, target) =>
    apply(signedOut, target.environmentId),
  );
  vi.spyOn(mcode.getBrowserAuthProviders, "run").mockReturnValue(
    Effect.succeed(["github", "google"]),
  );

  const provider = (children: ReactNode) => (
    <RegistryContext.Provider value={registry}>{children}</RegistryContext.Provider>
  );
  const host = provider(<McodeAuthDialogHost />);
  const sidebar = provider(
    <>
      <McodeAuthDialogHost />
      <McodeSidebarAccountCard environmentId={environmentId} />
    </>,
  );

  return {
    [Symbol.dispose]() {
      vi.restoreAllMocks();
      registry.dispose();
      primary.environmentId = null;
      localStorage.removeItem(MCODE_AUTH_DIALOG_DISMISSED_KEY);
      __setClientSettingsForTests(previousSettings);
    },
    apply,
    host,
    registry,
    sidebar,
  };
}

async function expectDialogOpen() {
  await expect.element(page.getByRole("dialog")).toBeVisible();
}

async function expectDialogClosed() {
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
}

async function closeDialog() {
  await page.getByRole("button", { name: "Maybe later" }).click();
  await expectDialogClosed();
}

it("auto-opens after onboarding on the workbench and never opens on welcome", async () => {
  using fixture = setup();
  await using screen = await render(fixture.host);
  await expectDialogOpen();
  await closeDialog();
  await screen.unmount();

  window.localStorage.removeItem(MCODE_AUTH_DIALOG_DISMISSED_KEY);
  await using welcome = await render(fixture.host, { router: "/welcome" });
  expect(welcome.router?.state.location.pathname).toBe("/welcome");
  await expectDialogClosed();
  await act(() => openMcodeAuthDialog(environmentId));
  await expectDialogClosed();
  await act(() => welcome.router!.navigate({ to: "/" }));
  await closeDialog();
});

it("persists Maybe later and does not auto-open again after remount", async () => {
  using fixture = setup();
  await using first = await render(fixture.host);
  await expectDialogOpen();
  await closeDialog();
  expect(localStorage.getItem(MCODE_AUTH_DIALOG_DISMISSED_KEY)).toBe("true");
  await first.unmount();

  await using _second = await render(fixture.host);
  await expectDialogClosed();
});

it("allows manual opening even when onboarding is incomplete and auto-open was dismissed", async () => {
  using fixture = setup({ onboardingCompleted: false });
  localStorage.setItem(MCODE_AUTH_DIALOG_DISMISSED_KEY, "true");
  await using _screen = await render(fixture.host);
  await expectDialogClosed();

  await act(() => openMcodeAuthDialog(environmentId));
  await expectDialogOpen();
  await closeDialog();
});

it("keeps the primary environment's automatic prompt closed after a secondary sign-in", async () => {
  using fixture = setup();
  const { apply, registry } = fixture;
  const secondaryId = EnvironmentId.make("mcode-secondary");
  vi.mocked(mcode.getStatus.run).mockImplementationOnce(() => apply(connected));
  const login = vi
    .spyOn(mcode.loginPassword, "run")
    .mockImplementation((_, target) => apply(connected, target.environmentId));
  await using _screen = await render(fixture.host);
  expect(registry.get(mcode.statusAtom(environmentId))?.connected).toBe(true);
  await act(() => registry.set(mcode.statusAtom(environmentId), signedOut));
  await expectDialogClosed();

  await act(() => openMcodeAuthDialog(secondaryId));
  await page.getByLabelText("Username").fill("secondary");
  await page.getByLabelText("Password", { exact: true }).fill("sample-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect(login).toHaveBeenCalledWith(registry, {
    environmentId: secondaryId,
    input: { username: "secondary", password: "sample-password" },
  });
  expect(localStorage.getItem(MCODE_AUTH_DIALOG_DISMISSED_KEY)).toBeNull();
  await expectDialogClosed();
});

it("enters two-factor verification when the pending status resolves after manual open", async () => {
  using fixture = setup({ onboardingCompleted: false });
  const { host, registry, apply } = fixture;
  const status = Promise.withResolvers<McodePlatformStatus>();
  const getStatus = vi
    .mocked(mcode.getStatus.run)
    .mockReturnValue(Effect.promise(() => status.promise).pipe(Effect.flatMap(apply)));

  await using _screen = await render(host);
  expect(getStatus).toHaveBeenCalledWith(registry, { environmentId, input: {} });
  expect(registry.get(mcode.statusAtom(environmentId))).toBeNull();
  await act(() => openMcodeAuthDialog(environmentId));
  await expect.element(page.getByLabelText("Username")).toBeVisible();

  await act(() => status.resolve(pendingTwoFactor));
  await expect.element(page.getByLabelText("Two-factor code")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Verify code" })).toBeEnabled();
  await closeDialog();
});

it("disables two-factor verification without permission while keeping permitted logout available", async () => {
  using fixture = setup({ onboardingCompleted: false });
  vi.mocked(mcode.verifyTwoFactor.permissionAtom).mockReturnValue(Atom.make(false));
  vi.mocked(mcode.getStatus.run).mockImplementation(() => fixture.apply(pendingTwoFactor));
  const logout = vi.spyOn(mcode.logout, "run").mockImplementation(() => fixture.apply(signedOut));
  await using _screen = await render(fixture.host);
  await act(() => openMcodeAuthDialog(environmentId));

  await expect.element(page.getByLabelText("Two-factor code")).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Verify code" })).toBeDisabled();
  await page.getByRole("button", { name: "Back" }).click();
  expect(logout).toHaveBeenCalledWith(fixture.registry, { environmentId, input: {} });
  await expect.element(page.getByLabelText("Username")).toBeVisible();
  await closeDialog();
});

it("opens from the signed-out sidebar in place", async () => {
  using fixture = setup({ onboardingCompleted: false });
  await using screen = await render(fixture.sidebar);
  await expect.element(screen.getByRole("button", { name: "Sign in to Mcode" })).toBeVisible();
  await screen.getByRole("button", { name: "Sign in to Mcode" }).click();
  await expectDialogOpen();
  expect(screen.router?.state.location.pathname).toBe("/");
  await closeDialog();
});

it("toggles password visibility without losing the entered password", async () => {
  using fixture = setup({ onboardingCompleted: false });
  await using _screen = await render(fixture.host);
  await act(() => openMcodeAuthDialog(environmentId));
  await page.getByLabelText("Password", { exact: true }).fill("secret-password");

  const password = page.getByLabelText("Password", { exact: true });
  await page.getByRole("button", { name: "Show password" }).click();
  await expect.element(password).toHaveAttribute("type", "text");
  await expect.element(password).toHaveValue("secret-password");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect.element(password).toHaveAttribute("type", "password");
  await expect.element(password).toHaveValue("secret-password");
  await closeDialog();
});

it("backs out of 2FA, signs in, reports the unlocked model count, and does not reopen after sign-out", async () => {
  using fixture = setup();
  const { apply, registry } = fixture;
  const login = vi
    .spyOn(mcode.loginPassword, "run")
    .mockImplementationOnce(() => apply(pendingTwoFactor))
    .mockImplementation(() => apply(connected));
  const verify = vi.spyOn(mcode.verifyTwoFactor, "run").mockImplementation(() => apply(connected));
  const logout = vi.spyOn(mcode.logout, "run").mockImplementation(() => apply(signedOut));
  using toast = vi.spyOn(toastManager, "add");
  await using _screen = await render(fixture.host);
  await expectDialogOpen();

  await page.getByLabelText("Username").fill("sample");
  await page.getByLabelText("Password", { exact: true }).fill("first-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect.element(page.getByLabelText("Two-factor code")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  expect(logout).toHaveBeenCalledWith(registry, { environmentId, input: {} });

  await page.getByLabelText("Password", { exact: true }).fill("second-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect(login).toHaveBeenCalledTimes(2);
  expect(verify).not.toHaveBeenCalled();
  await expectDialogClosed();
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "success",
      title: "Signed in to Mcode",
      description: "2 models unlocked",
    }),
  );
  expect(localStorage.getItem(MCODE_AUTH_DIALOG_DISMISSED_KEY)).toBeNull();

  await act(() => registry.set(mcode.statusAtom(environmentId), signedOut));
  await expectDialogClosed();
});

it("opens and reopens the authorization URL, then closes after the 3-second poll completes", async () => {
  using fixture = setup({ onboardingCompleted: false });
  const { registry } = fixture;
  const opened = vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  const attempt = {
    attemptId: "browser-attempt",
    displayCode: "AB12-CD34",
    authorizationUrl: "https://example.com/oauth/authorize?client=mcode",
    expiresIn: 300,
  };
  const start = vi.spyOn(mcode.startBrowserLogin, "run").mockReturnValue(Effect.succeed(attempt));
  const poll = vi
    .spyOn(mcode.pollBrowserLogin, "run")
    .mockReturnValueOnce(Effect.succeed({ state: "pending" }))
    .mockImplementation(() => Effect.succeed({ state: "completed", status: connected }));
  using _timers = fakeTimers();
  using toast = vi.spyOn(toastManager, "add");
  await using _screen = await render(fixture.host);
  await act(() => openMcodeAuthDialog(environmentId));
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect.element(page.getByText("AB12-CD34")).toBeVisible();
  await expect
    .element(page.getByRole("dialog"))
    .toHaveAccessibleDescription("Confirm this code matches in your browser to finish signing in.");
  expect(start).toHaveBeenCalledWith(registry, { environmentId, input: { provider: "google" } });
  expect(opened).toHaveBeenCalledWith(attempt.authorizationUrl);
  await page.getByRole("button", { name: "Open sign-in page" }).click();
  expect(opened).toHaveBeenCalledTimes(2);
  expect(opened).toHaveBeenLastCalledWith(attempt.authorizationUrl);

  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(poll).toHaveBeenCalledWith(registry, {
    environmentId,
    input: { attemptId: attempt.attemptId },
  });
  await act(() => vi.advanceTimersByTimeAsync(3000));
  await expectDialogClosed();
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: "2 models unlocked" }));
});

it("cancels an OAuth attempt and stops polling when Cancel is clicked", async () => {
  using fixture = setup({ onboardingCompleted: false });
  const { registry } = fixture;
  vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  vi.spyOn(mcode.startBrowserLogin, "run").mockReturnValue(
    Effect.succeed({
      attemptId: "cancel-attempt",
      displayCode: "CANCEL",
      authorizationUrl: "https://example.com/authorize",
      expiresIn: 300,
    }),
  );
  const cancel = vi.spyOn(mcode.cancelBrowserLogin, "run").mockReturnValue(Effect.void);
  const poll = vi
    .spyOn(mcode.pollBrowserLogin, "run")
    .mockReturnValue(Effect.succeed({ state: "pending" }));
  using _timers = fakeTimers();
  await using _screen = await render(fixture.host);
  await act(() => openMcodeAuthDialog(environmentId));
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(cancel).toHaveBeenCalledWith(registry, {
    environmentId,
    input: { attemptId: "cancel-attempt" },
  });
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(poll).not.toHaveBeenCalled();
  await closeDialog();
});

it("returns to the password form when browser authorization expires", async () => {
  using fixture = setup({ onboardingCompleted: false });
  vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  vi.spyOn(mcode.startBrowserLogin, "run").mockReturnValue(
    Effect.succeed({
      attemptId: "expired-attempt",
      displayCode: "EXPIRE",
      authorizationUrl: "https://example.com/authorize",
      expiresIn: 300,
    }),
  );
  vi.spyOn(mcode.pollBrowserLogin, "run").mockReturnValue(Effect.succeed({ state: "expired" }));
  using _timers = fakeTimers();
  await using _screen = await render(fixture.host);
  await act(() => openMcodeAuthDialog(environmentId));
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Browser sign-in expired. Try again.");
  await expect.element(page.getByLabelText("Username")).toBeVisible();
  await closeDialog();
});

it("cancels OAuth and stops polling when the dialog is closed mid-attempt", async () => {
  using fixture = setup({ onboardingCompleted: false });
  const { registry } = fixture;
  vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  vi.spyOn(mcode.startBrowserLogin, "run").mockReturnValue(
    Effect.succeed({
      attemptId: "close-attempt",
      displayCode: "CLOSE",
      authorizationUrl: "https://example.com/authorize",
      expiresIn: 300,
    }),
  );
  const cancel = vi.spyOn(mcode.cancelBrowserLogin, "run").mockReturnValue(Effect.void);
  const poll = vi
    .spyOn(mcode.pollBrowserLogin, "run")
    .mockReturnValue(Effect.succeed({ state: "pending" }));
  using _timers = fakeTimers();
  await using _screen = await render(fixture.host);
  await act(() => openMcodeAuthDialog(environmentId));
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  await userEvent.keyboard("{Escape}");
  await expectDialogClosed();
  expect(cancel).toHaveBeenCalledWith(registry, {
    environmentId,
    input: { attemptId: "close-attempt" },
  });
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(poll).not.toHaveBeenCalled();
  expect(localStorage.getItem(MCODE_AUTH_DIALOG_DISMISSED_KEY)).toBe("true");
});

it("cancels a browser login that resolves after dismiss and does not open its authorization URL", async () => {
  using fixture = setup({ onboardingCompleted: false });
  const { registry } = fixture;
  const attempt = {
    attemptId: "late-attempt",
    displayCode: "LATE",
    authorizationUrl: "https://example.com/late-authorize",
    expiresIn: 300,
  };
  const pending = Promise.withResolvers<typeof attempt>();
  const start = vi
    .spyOn(mcode.startBrowserLogin, "run")
    .mockReturnValue(Effect.promise(() => pending.promise));
  const cancel = vi.spyOn(mcode.cancelBrowserLogin, "run").mockReturnValue(Effect.void);
  const opened = vi.spyOn(ensureLocalApi().shell, "openExternal").mockResolvedValue(undefined);
  await using _screen = await render(fixture.host);
  await act(() => openMcodeAuthDialog(environmentId));
  await page.getByRole("button", { name: "Sign in with GitHub" }).click();
  expect(start).toHaveBeenCalledOnce();
  await closeDialog();
  expect(cancel).not.toHaveBeenCalled();

  await act(() => pending.resolve(attempt));
  expect(cancel).toHaveBeenCalledExactlyOnceWith(registry, {
    environmentId,
    input: { attemptId: attempt.attemptId },
  });
  expect(opened).not.toHaveBeenCalled();
  await expectDialogClosed();
});
