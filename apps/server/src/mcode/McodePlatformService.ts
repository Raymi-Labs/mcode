import { digest, nonce, uuid } from "./platformCrypto.ts";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as DateTime from "effect/DateTime";
import * as Path from "effect/Path";
import {
  MCODE_IDLE_RUNTIME,
  McodePlatformError,
  McodePlatformStatus,
} from "@t3tools/contracts/mcode/platform";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as S from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import { ServerConfig } from "../config.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { httpRequest, object, string, fail, list, type Request, type Reply } from "./upstream.ts";
import { mockRequest } from "./mockPlatform.ts";
import { fetchBilling } from "./billing.ts";
import { catalog, balance, attachServiceTiers } from "./catalog.ts";
import * as Managed from "./McodeManagedProviders.ts";
import * as Core from "./YuanhengCoreSidecar.ts";
import { resolveToken } from "./token.ts";

const Secrets = S.Struct({
  userId: S.String,
  sessionCookie: S.String,
  sharedApiToken: S.NullOr(S.String),
  tokenId: S.NullOr(S.Int),
  generation: S.String,
});
const Cache = S.Struct({
  tierSchema: S.optionalKey(S.Literal(1)),
  owner: S.String,
  status: McodePlatformStatus,
});
const isPlatformError = S.is(McodePlatformError);
const decodeSecrets = S.decodeEffect(S.fromJsonString(Secrets));
const decodeCache = S.decodeOption(S.fromJsonString(Cache));
const encodeCache = S.encodeEffect(S.fromJsonString(Cache));
const encodeSecrets = S.encodeEffect(S.fromJsonString(Secrets));
const err = (message: string) => new McodePlatformError({ message });
const boundary = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (e) => (isPlatformError(e) ? e : err("Platform request or response failed.")),
  });
const empty = (baseUrl: string, browserOrigin: string): McodePlatformStatus => ({
  runtime: MCODE_IDLE_RUNTIME,
  connected: false,
  requiresTwoFactor: false,
  baseUrl,
  websiteUrl: browserOrigin,
  topupUrl: browserOrigin + "/console/topup",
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
});
const hash = (value: string) => digest(value, "hex");
type Preferences = Pick<McodePlatformStatus, "selectedFilterGroup"> &
  Partial<Pick<McodePlatformStatus, "gatewayMode" | "routePreference">>;
type Provider = "github" | "google";
const make = Effect.gen(function* () {
  const managed = yield* Managed.McodeManagedProviders;
  let runtime: McodePlatformStatus["runtime"] | undefined;
  const fs = yield* FileSystem.FileSystem;
  const store = yield* ServerSecretStore;
  const { join } = yield* Path.Path;
  const dir = join((yield* ServerConfig).stateDir, "mcode");
  const path = join(dir, "platform-state.json");
  const configured = yield* Config.String("MCODE_PLATFORM_BASE_URL").pipe(Config.option);
  const baseUrl = new URL(Option.getOrElse(configured, () => "https://meta-api.vip")).origin;
  const mock = (yield* Config.String("MCODE_PLATFORM_MOCK").pipe(Config.withDefault("0"))) === "1";
  const browserOrigin = mock || Option.isSome(configured) ? baseUrl : "https://meta-api.com";
  const request: Request = mock
    ? mockRequest()
    : httpRequest(baseUrl, yield* FetchHttpClient.Fetch);
  const prefix = "mcode-" + hash((mock ? "mock:" : "live:") + baseUrl) + "-";
  const get = (name: string) =>
    store
      .get(prefix + name)
      .pipe(Effect.map((o) => (Option.isSome(o) ? new TextDecoder().decode(o.value) : null)));
  const set = (name: string, value: string) =>
    store.set(prefix + name, new TextEncoder().encode(value));
  const remove = (name: string) => store.remove(prefix + name);
  const readSecrets = Effect.gen(function* () {
    const raw = yield* get("session");
    return raw === null ? null : yield* decodeSecrets(raw);
  });
  const lock = yield* Semaphore.make(1);
  const guard = <A, E>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.mapError((e) =>
        isPlatformError(e) ? e : err("Could not access Mcode platform state."),
      ),
      Effect.uninterruptible,
      lock.withPermits(1),
    );
  const owner = (s: typeof Secrets.Type) => hash(prefix + s.userId + ":" + s.generation);
  const clearCache = fs.remove(path, { force: true });
  const status = Effect.gen(function* () {
    const s = yield* readSecrets;
    const cached = yield* fs.readFileString(path).pipe(
      Effect.catchIf(
        (e) => e.reason._tag === "NotFound",
        () => Effect.succeed(null),
      ),
    );
    let current = empty(baseUrl, browserOrigin);
    if (cached !== null) {
      const decoded = decodeCache(cached);
      if (
        Option.isSome(decoded) &&
        decoded.value.owner === (s ? owner(s) : prefix) &&
        decoded.value.status.baseUrl === baseUrl
      ) {
        current = decoded.value.status;
        if (!decoded.value.tierSchema)
          current = { ...current, models: current.models.map((m) => ({ ...m, serviceTiers: [] })) };
      } else yield* clearCache;
    }
    return {
      ...current,
      websiteUrl: browserOrigin,
      topupUrl: browserOrigin + "/console/topup",
      ...(runtime ? { runtime } : {}),
      connected: s !== null,
      userId: s?.userId ?? null,
      requiresTwoFactor: (yield* get("pending-2fa")) !== null,
      sharedTokenStatus:
        s && !s.sharedApiToken && current.sharedTokenStatus.state === "ready"
          ? {
              ...current.sharedTokenStatus,
              state: "invalid" as const,
              reason: "key_unavailable" as const,
            }
          : current.sharedTokenStatus,
    };
  });
  const persist = Effect.fnUntraced(function* (
    value: McodePlatformStatus,
    s: typeof Secrets.Type | null,
  ) {
    yield* fs.makeDirectory(dir, { recursive: true });
    const tmp = path + "." + uuid() + ".tmp";
    yield* fs
      .writeFileString(
        tmp,
        yield* encodeCache({
          tierSchema: 1,
          owner: s ? owner(s) : prefix,
          status: { ...value, runtime: MCODE_IDLE_RUNTIME, userId: null },
        }),
        { mode: 0o600 },
      )
      .pipe(
        Effect.andThen(fs.rename(tmp, path)),
        Effect.ensuring(fs.remove(tmp, { force: true }).pipe(Effect.ignore)),
      );
  });
  const reconcile = Effect.fnUntraced(function* (value: McodePlatformStatus, key: string | null) {
    runtime = undefined;
    runtime = yield* managed.reconcile(value, key);
    return { ...value, runtime };
  });
  const recover = Effect.gen(function* () {
    const value = yield* status;
    const key = (yield* readSecrets)?.sharedApiToken ?? null;
    if (runtime?.sidecarHealthy && !managed.alive()) {
      const recovered = yield* reconcile({ ...value, gatewayMode: "direct" }, key);
      return { ...recovered, gatewayMode: value.gatewayMode };
    }
    return yield* reconcile(value, key);
  });
  yield* recover.pipe(
    Effect.catch(() => Effect.logWarning("Mcode runtime initialization will be retried.")),
  );
  yield* managed.unexpectedExit.pipe(
    Effect.andThen(
      guard(
        Effect.gen(function* () {
          if (runtime?.sidecarHealthy && !managed.alive()) yield* recover;
        }),
      ),
    ),
    Effect.catch(() => Effect.logWarning("Mcode gateway recovery will be retried.")),
    Effect.forever,
    Effect.forkScoped,
  );
  let attempt:
    | { id: string; requestId: string; proof: string; expires: number; nextPoll: number }
    | undefined;
  const sync = Effect.fnUntraced(function* (cookie: string, userId: string, repair: boolean) {
    const old = yield* readSecrets;
    const previous = yield* status;
    const session = { cookie, userId };
    const tokenId = old?.userId === userId ? old.tokenId : null;
    const marker = "creation-" + hash(userId);
    const pending = (yield* get(marker)) !== null;
    const account = yield* boundary(async () => {
      const a = object((await request("/api/user/self", session)).body.data);
      if (String(a.id) !== userId) return fail("Platform returned a different account.");
      const gd = object((await request("/api/user/self/groups", session)).body.data);
      const groups = Object.entries(gd)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, value]) => {
          const row = object(value);
          return {
            id,
            name: typeof row.name === "string" ? row.name : id,
            description: typeof row.desc === "string" ? row.desc : id,
            ratio: typeof row.ratio === "number" ? row.ratio : null,
          };
        });
      const units = object((await request("/api/status", session)).body.data);
      return {
        username: string(a.username),
        displayName: typeof a.display_name === "string" ? a.display_name : null,
        preferred: typeof a.group === "string" ? a.group : "",
        balanceDisplay: balance(a.quota, units),
        groups,
        ...(await catalog(
          request,
          session,
          groups.map((g) => g.id),
        )),
      };
    });
    const { preferred, ...info } = account;
    const run = Effect.runPromiseWith(yield* Effect.context<never>());
    const now = yield* Clock.currentTimeMillis;
    const token = yield* boundary(() =>
      resolveToken(
        request,
        session,
        info.groups.map((g) => g.id),
        preferred,
        tokenId,
        repair,
        now,
        { pending, mark: () => run(set(marker, "pending")) },
      ),
    );
    const { key, ...sharedTokenStatus } = token;
    const secrets = {
      userId,
      sessionCookie: cookie,
      sharedApiToken: key,
      tokenId: token.tokenId,
      generation: uuid(),
    };
    const requestedGroup = old?.userId === userId ? previous.selectedFilterGroup : null;
    const selectedFilterGroup = info.groups.some((g) => g.id === requestedGroup)
      ? (requestedGroup ?? null)
      : null;
    const models = yield* boundary(() =>
      attachServiceTiers(request, session, info.models, selectedFilterGroup ?? token.primaryGroup),
    );
    const value: McodePlatformStatus = {
      ...(old?.userId === userId ? previous : empty(baseUrl, browserOrigin)),
      gatewayMode: previous.gatewayMode,
      routePreference: previous.routePreference,
      ...info,
      models,
      selectedFilterGroup,
      userId,
      sharedTokenStatus,
      connected: true,
      requiresTwoFactor: false,
      lastSyncedAt: DateTime.formatIso(yield* DateTime.now),
    };
    yield* set("session", yield* encodeSecrets(secrets));
    yield* remove("pending-2fa");
    yield* persist(value, secrets);
    // Finding the row also confirms an earlier POST when the row is now invalid.
    // Its owner can later delete and explicitly recreate it without a stale marker.
    if (token.state !== "missing") yield* remove(marker);
    attempt = undefined;
    return yield* reconcile(value, key);
  });
  const finish = Effect.fnUntraced(function* (reply: Reply) {
    const identity = yield* boundary(async () => {
      const a = object(reply.body.data);
      const id = a.id;
      if (
        !(typeof id === "number" && Number.isSafeInteger(id) && id > 0) &&
        !(typeof id === "string" && id.trim())
      )
        return fail("Missing login identity.");
      return { cookie: string(reply.cookie), id: String(id) };
    });
    return yield* sync(identity.cookie, identity.id, false);
  });
  const refresh = Effect.fnUntraced(function* (repair: boolean) {
    const s = yield* readSecrets;
    if (!s) return yield* err("Sign in first.");
    return yield* sync(s.sessionCookie, s.userId, repair);
  });
  return {
    getBillingSummary: Effect.fn("McodePlatformService.getBillingSummary")(
      function* ({
        startTimestamp,
        endTimestamp,
      }: {
        startTimestamp: number;
        endTimestamp: number;
      }) {
        const initial = yield* readSecrets;
        const loginRequired = new McodePlatformError({
          message: "Sign in to view settlement.",
          reason: "unauthenticated",
        });
        if (!initial) return yield* loginRequired;
        const summary = yield* Effect.result(
          boundary(() =>
            fetchBilling(
              request,
              { cookie: initial.sessionCookie, userId: initial.userId },
              startTimestamp,
              endTimestamp,
            ),
          ),
        );
        const current = yield* readSecrets;
        if (!current || owner(current) !== owner(initial)) return yield* loginRequired;
        if (summary._tag === "Failure") return yield* summary.failure;
        return {
          ...summary.success,
          accountId: current.userId,
          fetchedAt: Math.floor((yield* Clock.currentTimeMillis) / 1000),
        };
      },
      (effect) =>
        effect.pipe(
          Effect.mapError((e) => (isPlatformError(e) ? e : err("Settlement unavailable."))),
        ),
    ),
    getStatus: Effect.fn("McodePlatformService.getStatus")(function* () {
      if (!runtime || (runtime.sidecarHealthy && !managed.alive())) return yield* recover;
      runtime = {
        ...runtime,
        ...(runtime.sidecarHealthy
          ? { activeRoute: yield* Effect.promise(managed.activeRoute) }
          : {}),
        managedInstances: { ...runtime.managedInstances, ...(yield* managed.cliAvailability) },
      };
      return yield* status;
    }, guard),
    loginPassword: Effect.fn("McodePlatformService.loginPassword")(function* (input: {
      username: string;
      password: string;
    }) {
      attempt = undefined;
      yield* remove("pending-2fa");
      const reply = yield* boundary(() => request("/api/user/login", undefined, input));
      const data = yield* boundary(async () => object(reply.body.data));
      if (data.require_2fa === true || data.require2fa === true) {
        if (!reply.cookie) return yield* err("Missing verification session.");
        yield* set("pending-2fa", reply.cookie);
        return yield* status;
      }
      return yield* finish(reply);
    }, guard),
    verifyTwoFactor: Effect.fn("McodePlatformService.verifyTwoFactor")(function* (input: {
      code: string;
    }) {
      const cookie = yield* get("pending-2fa");
      if (!cookie) return yield* err("No pending two-factor challenge.");
      return yield* finish(
        yield* boundary(() => request("/api/user/login/2fa", { cookie }, input)),
      );
    }, guard),
    getBrowserAuthProviders: Effect.fn("McodePlatformService.getBrowserAuthProviders")(() =>
      boundary(async () => {
        const data = object((await request("/api/desktop-auth/capabilities")).body.data);
        if (data.protocol_version !== 1) return fail("Unsupported browser login protocol.");
        return list(data.providers).filter((p): p is Provider => p === "github" || p === "google");
      }),
    ),
    startBrowserLogin: Effect.fn("McodePlatformService.startBrowserLogin")(function* (input: {
      provider: Provider;
    }) {
      if (yield* readSecrets) return yield* err("Sign out before browser login.");
      attempt = undefined;
      yield* remove("pending-2fa");
      const proof = nonce();
      const challenge = digest(proof, "base64url");
      const { requestId, displayCode } = yield* boundary(async () => {
        const data = object(
          (await request("/api/desktop-auth/start", undefined, { ...input, challenge })).body.data,
        );
        const id = string(data.request_id),
          code = string(data.display_code);
        if (
          !/^[\w-]{43}$/.test(id) ||
          Buffer.from(id, "base64url").toString("base64url") !== id ||
          !/^[\da-f]{8}$/i.test(code) ||
          data.expires_in !== 300
        )
          return fail("Invalid browser login challenge.");
        return { requestId: id, displayCode: code };
      });
      const id = uuid();
      attempt = {
        id,
        proof,
        requestId,
        expires: (yield* Clock.currentTimeMillis) + 300000,
        nextPoll: 0,
      };
      return {
        attemptId: id,
        displayCode,
        authorizationUrl: browserOrigin + "/desktop-login?request_id=" + requestId,
        expiresIn: 300,
      };
    }, guard),
    pollBrowserLogin: Effect.fn("McodePlatformService.pollBrowserLogin")(function* ({
      attemptId,
    }: {
      attemptId: string;
    }) {
      const a = attempt;
      const now = yield* Clock.currentTimeMillis;
      if (!a || a.id !== attemptId) return { state: "expired" } as const;
      if (now >= a.expires) {
        attempt = undefined;
        return { state: "expired" } as const;
      }
      if (now < a.nextPoll) return { state: "pending" } as const;
      a.nextPoll = now + 3000;
      const reply = yield* boundary(() =>
        request("/api/desktop-auth/exchange", undefined, {
          request_id: a.requestId,
          verifier: a.proof,
        }),
      );
      if (reply.expired || (yield* Clock.currentTimeMillis) >= a.expires) {
        attempt = undefined;
        return { state: "expired" } as const;
      }
      if ((yield* boundary(async () => object(reply.body.data))).status === "pending")
        return { state: "pending" } as const;
      attempt = undefined;
      return { state: "completed", status: yield* finish(reply) } as const;
    }, guard),
    cancelBrowserLogin: Effect.fn("McodePlatformService.cancelBrowserLogin")(
      ({ attemptId }: { attemptId?: string }) =>
        Effect.sync(() => {
          if (!attemptId || attempt?.id === attemptId) attempt = undefined;
        }),
      guard,
    ),
    refresh: Effect.fn("McodePlatformService.refresh")(
      (_input: { forcePricing?: boolean }) => refresh(false),
      guard,
    ),
    repairToken: Effect.fn("McodePlatformService.repairToken")(() => refresh(true), guard),
    updatePreferences: Effect.fn("McodePlatformService.updatePreferences")(function* (
      input: Preferences,
    ) {
      const current = yield* status;
      if (
        input.selectedFilterGroup &&
        !current.groups.some((g) => g.id === input.selectedFilterGroup)
      )
        return yield* err("Unknown catalog group.");
      const next = { ...current, ...input };
      const session = yield* readSecrets;
      if (
        session &&
        input.selectedFilterGroup !== undefined &&
        input.selectedFilterGroup !== current.selectedFilterGroup
      ) {
        next.models = yield* boundary(() =>
          attachServiceTiers(
            request,
            { cookie: session.sessionCookie, userId: session.userId },
            current.models,
            input.selectedFilterGroup ?? current.sharedTokenStatus.primaryGroup,
          ),
        );
      }
      yield* persist(next, session);
      return yield* reconcile(next, session?.sharedApiToken ?? null);
    }, guard),
    logout: Effect.fn("McodePlatformService.logout")(function* () {
      attempt = undefined;
      yield* remove("session");
      yield* remove("pending-2fa");
      yield* clearCache;
      return yield* reconcile(empty(baseUrl, browserOrigin), null);
    }, guard),
    getResolvedCredentials: Effect.fn("McodePlatformService.getResolvedCredentials")(function* () {
      const current = yield* status;
      const s = yield* readSecrets;
      return {
        connected: current.connected,
        userId: current.userId,
        sharedApiToken: s?.sharedApiToken ?? null,
        status: current,
      };
    }, guard),
  };
});
export class McodePlatformService extends Context.Service<
  McodePlatformService,
  Effect.Success<typeof make>
>()("t3/mcode/McodePlatformService") {}
export const layer = Layer.effect(McodePlatformService, make).pipe(
  Layer.provide(Managed.layer.pipe(Layer.provide(Core.layer))),
);
