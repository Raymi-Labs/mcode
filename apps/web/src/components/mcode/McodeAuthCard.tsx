import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { ProviderInstanceId, type EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useContext, useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { isWebUrl } from "../../browser/webUrl";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { formatEnvironmentQueryError } from "../../state/query";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

import { usePlatformCommand } from "./usePlatformCommand";

function McodeSignIn({
  environmentId,
  twoFactor,
}: {
  environmentId: EnvironmentId;
  twoFactor: boolean;
}) {
  const gt = useGT();
  const { run, busy, error, setError } = usePlatformCommand(environmentId);
  const allowed = useAtomValue(mcode.loginPassword.permissionAtom(environmentId));
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [code, setCode] = useState("");
  const [providers, setProviders] = useState<readonly ("github" | "google")[]>([]);
  const [attempt, setAttempt] = useState<{
    attemptId: string;
    displayCode: string;
    authorizationUrl: string;
  } | null>(null);
  const registry = useContext(RegistryContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the browser methods offered by this environment.
  useEffect(() => {
    const controller = new AbortController();
    if (allowed)
      void runAtomCommand(
        registry,
        mcode.getBrowserAuthProviders,
        { environmentId, input: {} },
        { signal: controller.signal, reportFailure: false },
      ).then((result) => {
        if (!controller.signal.aborted && result._tag === "Success") setProviders(result.value);
      });
    return () => controller.abort();
  }, [allowed, environmentId, registry]);
  const poll = useEffectEvent(async (attemptId: string, signal: AbortSignal) => {
    const result = await runAtomCommand(
      registry,
      mcode.pollBrowserLogin,
      { environmentId, input: { attemptId } },
      { reportFailure: false },
    );
    if (signal.aborted) return false;
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause));
    else if (result.value.state !== "pending") {
      setAttempt(null);
      setError(result.value.state === "expired" ? gt`Browser sign-in expired. Try again.` : null);
      return false;
    }
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls a single browser authorization attempt until completion or unmount.
  useEffect(() => {
    if (!attempt || !allowed) return;
    const controller = new AbortController();
    const tick = async () => {
      if (await poll(attempt.attemptId, controller.signal)) timer = window.setTimeout(tick, 3000);
    };
    let timer = window.setTimeout(tick, 3000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [attempt, allowed]);
  const open = (url: string) =>
    isWebUrl(url)
      ? ensureLocalApi()
          .shell.openExternal(url)
          .catch(() => setError(gt`Unable to open link.`))
      : setError(gt`Unable to open link.`);
  return (
    <fieldset disabled={!allowed || busy} className="grid max-w-md gap-3">
      {attempt ? (
        <>
          <span>
            {gt`Verification code`} <strong>{attempt.displayCode}</strong>
          </span>
          <Button onClick={() => void open(attempt.authorizationUrl)}>
            <T>Open sign-in page</T>
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              if ((await run(mcode.cancelBrowserLogin, { attemptId: attempt.attemptId })) !== null)
                setAttempt(null);
            }}
          >
            <T>Cancel</T>
          </Button>
        </>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (twoFactor) await run(mcode.verifyTwoFactor, { code: code.trim() });
            else if (await run(mcode.loginPassword, { username: username.trim(), password }))
              setPassword("");
          }}
        >
          {twoFactor ? (
            <label>
              <T>Two-factor code</T>
              <Input
                required
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          ) : (
            <>
              <label>
                <T>Username</T>
                <Input
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
              <label>
                <T>Password</T>
                <Input
                  required
                  type={visible ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <Button type="button" variant="ghost-muted" onClick={() => setVisible(!visible)}>
                {visible ? gt`Hide password` : gt`Show password`}
              </Button>
            </>
          )}
          <Button type="submit">{twoFactor ? gt`Verify code` : gt`Sign in`}</Button>
          {twoFactor ? (
            <Button type="button" variant="outline" onClick={() => void run(mcode.logout, {})}>
              <T>Back</T>
            </Button>
          ) : (
            providers.map((provider) => (
              <Button
                key={provider}
                type="button"
                variant="outline"
                onClick={async () => {
                  const started = await run(mcode.startBrowserLogin, { provider });
                  if (started) {
                    setAttempt(started);
                    await open(started.authorizationUrl);
                  }
                }}
              >
                {provider === "github" ? gt`Sign in with GitHub` : gt`Sign in with Google`}
              </Button>
            ))
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}

export function McodeAuthCard({
  environmentId,
  children,
}: {
  environmentId: EnvironmentId;
  children?: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { run, busy, error } = usePlatformCommand(environmentId);
  const status = useAtomValue(mcode.statusAtom(environmentId));
  const readable = useAtomValue(mcode.getStatus.permissionAtom(environmentId));
  const manageable = useAtomValue(mcode.logout.permissionAtom(environmentId));
  const load = useEffectEvent(() => {
    void run(mcode.getStatus, {});
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the remote account when its environment becomes available.
  useEffect(() => {
    if (readable) load();
  }, [readable]);
  if (!readable)
    return (
      <p>
        <T>Account details are unavailable for this connection.</T>
      </p>
    );
  const cli = status?.runtime.managedInstances;
  return (
    <section className="grid gap-3 py-4 text-sm">
      <h2 className="text-base font-semibold">
        <T>Mcode Platform</T>
      </h2>
      {status?.connected && cli ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{status.displayName || status.username}</Badge>
            {status.balanceDisplay && (
              <span>
                {gt`Balance`} {status.balanceDisplay.symbol}
                {status.balanceDisplay.amount}
              </span>
            )}
            <span>
              {gt`Unlocked models`} {status.models.length}
            </span>
            <Badge variant="outline">
              {status.runtime.effectiveGatewayMode === "sidecar"
                ? gt`yuanheng-core Sidecar`
                : gt`Direct`}
            </Badge>
            {status.runtime.activeRoute}
          </div>
          <div>
            {gt`Unified token`}{" "}
            {status.sharedTokenStatus.state === "ready"
              ? gt`Ready`
              : status.sharedTokenStatus.state === "missing"
                ? gt`Missing`
                : gt`Invalid`}
            {status.sharedTokenStatus.state !== "ready" && (
              <Button
                disabled={busy || !manageable}
                onClick={() => void run(mcode.repairToken, {})}
              >
                <T>Repair token</T>
              </Button>
            )}
          </div>
          {(["claude", "codex"] as const).map((host) => {
            const installed = host === "claude" ? cli.claudeCliInstalled : cli.codexCliInstalled;
            return (
              <div key={host} className="flex items-center gap-2">
                {host === "claude" ? gt`Claude Code` : gt`Codex CLI`}{" "}
                {installed ? (
                  gt`Installed`
                ) : (
                  <Button
                    variant="outline"
                    onClick={() =>
                      void navigate({
                        to: "/settings/providers",
                        search: {
                          environmentId,
                          instanceId: ProviderInstanceId.make("meta-" + host),
                        },
                      })
                    }
                  >
                    <T>Open provider setup</T>
                  </Button>
                )}
              </div>
            );
          })}
          {children}
        </>
      ) : status ? (
        <McodeSignIn environmentId={environmentId} twoFactor={status.requiresTwoFactor} />
      ) : busy ? (
        <p>
          <T>Loading…</T>
        </p>
      ) : (
        <Button onClick={() => void run(mcode.getStatus, {})}>
          <T>Retry</T>
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
