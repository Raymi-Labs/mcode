import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { T, part, plural, useGT, useMessages } from "gt-react";
import { CircleAlertIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { create } from "zustand";
import * as Schema from "effect/Schema";
import { useLocation } from "@tanstack/react-router";
import { useContext, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, useClientSettingsHydrationStatus } from "../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { formatEnvironmentQueryError } from "../../state/query";
import { mcode } from "../../state/mcode";
import { useMcodeStatus } from "./useMcodeStatus";
import { ensureLocalApi } from "../../localApi";
import { isWebUrl } from "@t3tools/shared/url";
import { Button, InlineButton } from "../ui/button";
import { Alert, AlertDescription } from "../ui/alert";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Label } from "../ui/label";
import { Separator } from "../ui/separator";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { GitHubIcon, GoogleIcon } from "../Icons";
import { T3AppIcon } from "../T3AppIcon";

export const MCODE_AUTH_DIALOG_DISMISSED_KEY = "mcode:auth-dialog-dismissed:v1";

type BrowserLoginAttempt = {
  attemptId: string;
  displayCode: string;
  authorizationUrl: string;
};

const useDialogStore = create<{
  manualOpen: boolean;
  manualEnvironmentId: EnvironmentId | null;
}>(() => ({
  manualOpen: false,
  manualEnvironmentId: null,
}));

export function openMcodeAuthDialog(environmentId?: EnvironmentId): void {
  useDialogStore.setState({
    manualOpen: true,
    manualEnvironmentId: environmentId ?? null,
  });
}

export function McodeAuthDialogHost() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const hydrationStatus = useClientSettingsHydrationStatus();
  const onboardingCompletedAt = useClientSettings((settings) => settings.onboardingCompletedAt);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const manualOpen = useDialogStore((state) => state.manualOpen);
  const manualEnvironmentId = useDialogStore((state) => state.manualEnvironmentId);

  if (pathname === "/welcome") return null;

  const targetEnvironmentId = manualOpen
    ? (manualEnvironmentId ?? primaryEnvironmentId)
    : primaryEnvironmentId;
  if (targetEnvironmentId === null) return null;

  return (
    <McodeAuthDialogController
      environmentId={targetEnvironmentId}
      canAutoOpen={
        targetEnvironmentId === primaryEnvironmentId &&
        hydrationStatus === "ready" &&
        onboardingCompletedAt !== null
      }
      manualOpen={manualOpen}
    />
  );
}

function McodeAuthDialogController({
  environmentId,
  canAutoOpen,
  manualOpen,
}: {
  environmentId: EnvironmentId;
  canAutoOpen: boolean;
  manualOpen: boolean;
}) {
  const status = useMcodeStatus(environmentId);
  const canLogin = useAtomValue(mcode.loginPassword.permissionAtom(environmentId));
  const [dismissed, setDismissed] = useLocalStorage(
    MCODE_AUTH_DIALOG_DISMISSED_KEY,
    false,
    Schema.Boolean,
  );
  const [autoState, setAutoState] = useState<{ envId: EnvironmentId; open: boolean } | null>(null);

  if (canAutoOpen && status !== null && autoState?.envId !== environmentId) {
    setAutoState({
      envId: environmentId,
      open: !status.connected && !dismissed && canLogin,
    });
  }

  const closeDialog = () => {
    useDialogStore.setState({ manualOpen: false, manualEnvironmentId: null });
    if (canAutoOpen) setAutoState({ envId: environmentId, open: false });
  };
  const onDismiss = () => {
    setDismissed(true);
    closeDialog();
  };

  const isOpen = manualOpen || (!dismissed && autoState?.envId === environmentId && autoState.open);
  if (!isOpen) return null;

  return (
    <McodeAuthDialog
      key={environmentId}
      environmentId={environmentId}
      status={status}
      canLogin={canLogin}
      onDismiss={onDismiss}
      onSignedIn={closeDialog}
    />
  );
}

function McodeAuthDialog({
  environmentId,
  status,
  canLogin,
  onDismiss,
  onSignedIn,
}: {
  environmentId: EnvironmentId;
  status: McodePlatformStatus | null;
  canLogin: boolean;
  onDismiss: () => void;
  onSignedIn: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const canVerifyTwoFactor = useAtomValue(mcode.verifyTwoFactor.permissionAtom(environmentId));
  const canLogout = useAtomValue(mcode.logout.permissionAtom(environmentId));
  const [passwordNeedsTwoFactor, setPasswordNeedsTwoFactor] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [attempt, setAttempt] = useState<BrowserLoginAttempt | null>(null);
  const attemptRef = useRef<BrowserLoginAttempt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    "password" | "verify" | "browser" | "logout" | null
  >(null);
  const [providers, setProviders] = useState<readonly ("github" | "google")[]>([]);
  const mountedRef = useRef(true);

  const isLoading = pendingAction !== null;
  const needsTwoFactor =
    pendingAction !== "browser" && (passwordNeedsTwoFactor || status?.requiresTwoFactor);
  const currentState = attempt ? "oauth-waiting" : needsTwoFactor ? "2fa" : "password";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load the browser auth methods offered by this environment.
  useEffect(() => {
    if (!canLogin) return;
    const controller = new AbortController();
    void runAtomCommand(
      registry,
      mcode.getBrowserAuthProviders,
      { environmentId, input: {} },
      { signal: controller.signal, reportFailure: false },
    ).then((result) => {
      if (!controller.signal.aborted && result._tag === "Success") setProviders(result.value);
    });
    return () => controller.abort();
  }, [canLogin, environmentId, registry]);

  const cancelAttempt = (attemptId: string) => {
    void runAtomCommand(
      registry,
      mcode.cancelBrowserLogin,
      { environmentId, input: { attemptId } },
      { reportFailure: false },
    );
  };
  const cancelActiveAttempt = () => {
    const activeAttempt = attemptRef.current;
    if (activeAttempt === null) return;
    attemptRef.current = null;
    cancelAttempt(activeAttempt.attemptId);
  };

  const cancelAttemptOnUnmount = useEffectEvent(cancelActiveAttempt);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel a live server-side browser login only on actual unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelAttemptOnUnmount();
    };
  }, []);

  const handleLoginSuccess = (nextStatus?: McodePlatformStatus | null) => {
    onSignedIn();
    const modelCount = nextStatus?.models.length ?? status?.models.length ?? 0;
    const description =
      modelCount > 0
        ? gt`${plural(
            { count: modelCount },
            {
              one: part`${{ count: modelCount }} model unlocked`,
              other: part`${{ count: modelCount }} models unlocked`,
            },
          )}`
        : gt`Successfully signed in`;
    toastManager.add({
      type: "success",
      title: gt`Signed in to Mcode`,
      description,
    });
  };

  const pollBrowserLogin = useEffectEvent(
    async (activeAttempt: BrowserLoginAttempt, signal: AbortSignal) => {
      const result = await runAtomCommand(
        registry,
        mcode.pollBrowserLogin,
        { environmentId, input: { attemptId: activeAttempt.attemptId } },
        { signal, reportFailure: false },
      );
      if (signal.aborted || attemptRef.current?.attemptId !== activeAttempt.attemptId) return false;

      if (result._tag === "Failure") {
        setError(formatEnvironmentQueryError(result.cause, m));
        attemptRef.current = null;
        setAttempt(null);
        return false;
      }

      if (result.value.state === "expired") {
        setError(gt`Browser sign-in expired. Try again.`);
        attemptRef.current = null;
        setAttempt(null);
        return false;
      }

      if (result.value.state !== "pending") {
        const nextStatus = result.value.status ?? registry.get(mcode.statusAtom(environmentId));
        attemptRef.current = null;
        setAttempt(null);
        handleLoginSuccess(nextStatus);
        return false;
      }

      return true;
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- poll one browser authorization attempt until it finishes, expires, or the dialog closes.
  useEffect(() => {
    if (attempt === null || !canLogin) return;
    const controller = new AbortController();
    let timer: number | undefined;
    const tick = async () => {
      if (await pollBrowserLogin(attempt, controller.signal)) {
        timer = window.setTimeout(tick, 3000);
      }
    };
    timer = window.setTimeout(tick, 3000);
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [attempt, canLogin]);

  const openExternal = (url: string) => {
    if (!isWebUrl(url)) {
      setError(gt`Unable to open link.`);
      return;
    }
    void ensureLocalApi()
      .shell.openExternal(url)
      .catch(() => setError(gt`Unable to open link.`));
  };

  const handlePasswordSubmit = async () => {
    if (!username.trim() || !password.trim()) {
      setError(gt`Please enter username and password.`);
      return;
    }
    setError(null);
    setPendingAction("password");
    const result = await runAtomCommand(
      registry,
      mcode.loginPassword,
      { environmentId, input: { username: username.trim(), password } },
      { reportFailure: false },
    );
    if (!mountedRef.current) return;
    setPendingAction(null);

    if (result._tag === "Success") {
      const nextStatus = result.value;
      if (nextStatus.requiresTwoFactor) {
        setPasswordNeedsTwoFactor(true);
        setPassword("");
      } else if (nextStatus.connected) {
        handleLoginSuccess(nextStatus);
      }
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
  };

  const handleTwoFactorSubmit = async () => {
    if (!canVerifyTwoFactor || isLoading) return;
    if (!twoFactorCode.trim()) {
      setError(gt`Please enter the verification code.`);
      return;
    }
    setError(null);
    setPendingAction("verify");
    const result = await runAtomCommand(
      registry,
      mcode.verifyTwoFactor,
      { environmentId, input: { code: twoFactorCode.trim() } },
      { reportFailure: false },
    );
    if (!mountedRef.current) return;
    setPendingAction(null);

    if (result._tag === "Success" && result.value.connected) {
      handleLoginSuccess(result.value);
    } else {
      setError(
        result._tag === "Failure"
          ? formatEnvironmentQueryError(result.cause, m)
          : gt`Verification failed`,
      );
    }
  };

  const handleBrowserLogin = async (provider: "github" | "google") => {
    setError(null);
    setPendingAction("browser");
    const result = await runAtomCommand(
      registry,
      mcode.startBrowserLogin,
      { environmentId, input: { provider } },
      { reportFailure: false },
    );
    if (!mountedRef.current) {
      if (result._tag === "Success") cancelAttempt(result.value.attemptId);
      return;
    }
    setPendingAction(null);

    if (result._tag === "Success") {
      const nextAttempt = result.value;
      attemptRef.current = nextAttempt;
      setAttempt(nextAttempt);
      openExternal(nextAttempt.authorizationUrl);
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
  };

  const handleDismiss = () => {
    mountedRef.current = false;
    cancelActiveAttempt();
    onDismiss();
  };

  const handleOAuthCancel = () => {
    cancelActiveAttempt();
    setAttempt(null);
    setError(null);
  };

  const handleTwoFactorBack = async () => {
    if (!canLogout || isLoading) return;
    setError(null);
    setPendingAction("logout");
    const result = await runAtomCommand(
      registry,
      mcode.logout,
      { environmentId, input: {} },
      { reportFailure: false },
    );
    if (!mountedRef.current) return;
    setPendingAction(null);
    if (result._tag === "Failure") {
      setError(formatEnvironmentQueryError(result.cause, m));
      return;
    }
    setPasswordNeedsTwoFactor(false);
    setTwoFactorCode("");
  };

  const openSignInPage = () => {
    if (attempt !== null) openExternal(attempt.authorizationUrl);
  };

  const usernameInputId = useId();
  const passwordInputId = useId();
  const twoFactorInputId = useId();
  const hasPasswordForm = currentState === "password";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) handleDismiss();
      }}
    >
      <DialogPopup className="sm:max-w-[400px]">
        <DialogHeader>
          <div className="flex flex-col items-center gap-2 text-center">
            <T3AppIcon className="size-10 rounded-xl shadow-xs ring-1 ring-border/70" />
            <DialogTitle>
              {currentState === "password"
                ? gt`Sign in to Mcode`
                : currentState === "2fa"
                  ? gt`Two-factor verification`
                  : gt`Continue in browser`}
            </DialogTitle>
            <DialogDescription>
              {currentState === "password"
                ? gt`Use your Meta API account and balance to unlock all platform models.`
                : currentState === "2fa"
                  ? gt`Enter the verification code from your authenticator app.`
                  : gt`Confirm this code matches in your browser to finish signing in.`}
            </DialogDescription>
          </div>
        </DialogHeader>

        <DialogPanel>
          {hasPasswordForm && (
            <form
              className="flex flex-col gap-3.5"
              onSubmit={(event) => {
                event.preventDefault();
                void handlePasswordSubmit();
              }}
            >
              <fieldset disabled={!canLogin || isLoading} className="flex flex-col gap-3.5">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={usernameInputId}>
                    <T>Username</T>
                  </Label>
                  <Input
                    id={usernameInputId}
                    size="lg"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={passwordInputId}>
                    <T>Password</T>
                  </Label>
                  <InputGroup>
                    <InputGroupInput
                      id={passwordInputId}
                      size="lg"
                      type={passwordVisible ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                    <InputGroupAddon align="inline-end">
                      <Button
                        type="button"
                        variant="ghost-muted"
                        size="icon-xs"
                        aria-label={passwordVisible ? gt`Hide password` : gt`Show password`}
                        aria-pressed={passwordVisible}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setPasswordVisible(!passwordVisible)}
                      >
                        {passwordVisible ? (
                          <EyeOffIcon className="size-4" aria-hidden />
                        ) : (
                          <EyeIcon className="size-4" aria-hidden />
                        )}
                      </Button>
                    </InputGroupAddon>
                  </InputGroup>
                </div>

                {!canLogin && (
                  <Alert variant="error" size="compact">
                    <CircleAlertIcon aria-hidden className="size-4" />
                    <AlertDescription>
                      <T>Sign-in is not available for this environment.</T>
                    </AlertDescription>
                  </Alert>
                )}
                {error && <AuthError message={error} />}

                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  disabled={!canLogin || isLoading}
                >
                  {isLoading ? (
                    <>
                      <Spinner size="sm" tone="muted" />
                      <T>Signing in…</T>
                    </>
                  ) : (
                    <T>Sign in</T>
                  )}
                </Button>
              </fieldset>

              {providers.length > 0 && (
                <>
                  <div className="flex items-center gap-2">
                    <Separator className="flex-1" />
                    <span className="text-xs text-muted-foreground">
                      <T>Or continue with</T>
                    </span>
                    <Separator className="flex-1" />
                  </div>
                  <div
                    className={`grid gap-2.5 ${providers.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}
                  >
                    {providers.map((provider) => (
                      <Button
                        key={provider}
                        type="button"
                        variant="outline"
                        size="lg"
                        className="w-full"
                        aria-label={
                          provider === "github" ? gt`Sign in with GitHub` : gt`Sign in with Google`
                        }
                        disabled={!canLogin || isLoading}
                        onClick={() => void handleBrowserLogin(provider)}
                      >
                        {provider === "github" ? (
                          <GitHubIcon className="size-4 text-foreground" />
                        ) : (
                          <GoogleIcon className="size-4" />
                        )}
                        <span>{provider === "github" ? <T>GitHub</T> : <T>Google</T>}</span>
                      </Button>
                    ))}
                  </div>
                </>
              )}

              {isWebUrl(status?.websiteUrl ?? "") && (
                <p className="text-center text-xs text-muted-foreground">
                  <T>Don't have an account?</T>{" "}
                  <InlineButton
                    touchTarget="padded"
                    onClick={() => openExternal(status!.websiteUrl!)}
                  >
                    <span className="font-semibold text-foreground underline decoration-current/65 underline-offset-2">
                      <T>Sign up</T>
                    </span>
                  </InlineButton>
                </p>
              )}
            </form>
          )}

          {currentState === "2fa" && (
            <form
              className="flex flex-col gap-3.5"
              onSubmit={(event) => {
                event.preventDefault();
                void handleTwoFactorSubmit();
              }}
            >
              <fieldset
                disabled={!canVerifyTwoFactor || isLoading}
                className="flex flex-col gap-1.5"
              >
                <Label htmlFor={twoFactorInputId}>
                  <T>Two-factor code</T>
                </Label>
                <Input
                  id={twoFactorInputId}
                  size="lg"
                  font="mono"
                  type="text"
                  required
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  value={twoFactorCode}
                  onChange={(event) => setTwoFactorCode(event.target.value)}
                />
              </fieldset>
              {error && <AuthError message={error} />}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="flex-1"
                  onClick={() => void handleTwoFactorBack()}
                  disabled={!canLogout || isLoading}
                >
                  <T>Back</T>
                </Button>
                <Button
                  type="submit"
                  size="lg"
                  className="flex-1"
                  disabled={!canVerifyTwoFactor || isLoading}
                >
                  {pendingAction === "verify" ? (
                    <>
                      <Spinner size="sm" tone="muted" />
                      <T>Verifying…</T>
                    </>
                  ) : (
                    <T>Verify code</T>
                  )}
                </Button>
              </div>
            </form>
          )}

          {currentState === "oauth-waiting" && attempt !== null && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col items-center gap-2 rounded-xl border border-border/70 bg-muted/40 p-4 text-center">
                <span className="select-all font-mono text-2xl font-semibold tracking-widest tabular-nums text-foreground">
                  {attempt.displayCode}
                </span>
                <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Spinner size="xs" tone="muted" />
                  <T>Waiting for browser authorization…</T>
                </div>
              </div>
              {error && <AuthError message={error} />}
              <Button
                type="button"
                size="lg"
                className="w-full"
                onClick={openSignInPage}
                disabled={isLoading}
              >
                <T>Open sign-in page</T>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="w-full"
                onClick={handleOAuthCancel}
                disabled={isLoading}
              >
                <T>Cancel</T>
              </Button>
            </div>
          )}
        </DialogPanel>

        <DialogFooter variant="bare">
          <Button variant="ghost-muted" size="sm" onClick={handleDismiss}>
            <T>Maybe later</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function AuthError({ message }: { message: string }) {
  return (
    <Alert variant="error" size="compact">
      <CircleAlertIcon aria-hidden className="size-4" />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
