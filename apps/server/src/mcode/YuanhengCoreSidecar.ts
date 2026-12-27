// oxlint-disable effecttsgo/node-builtin-import -- The native process adapter retains the spawned ChildProcess through exit and escalates only that handle.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import type { McodePlatformStatus, McodeRuntimeStatus } from "@t3tools/contracts/mcode/platform";
import { vendorCliInstallDirectories } from "@t3tools/shared/vendorCliInstall";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as S from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { CodexInstallation } from "../provider/CodexInstallation.ts";
import { ServerConfig } from "../config.ts";
import { privateWrite, managedDirectory } from "./managedFiles.ts";

const routes = {
  primary: "meta-api.com",
  relay: "meta-api.vip",
  cloudflare: "nan.meta-api.vip",
} as const;
const RouteId = S.Literals(["primary", "relay", "cloudflare"]);
const readRoutes = S.decodeUnknownSync(
  S.Struct({
    policy: S.Struct({ mode: S.Literals(["auto", "fixed"]), fixedRouteId: RouteId }),
    revision: S.Int,
    selectedRouteId: RouteId,
  }),
);
const readInfo = S.decodeUnknownSync(S.Struct({ pid: S.Int, configDir: S.String }));
const readRuntime = S.decodeUnknownSync(
  S.fromJsonString(S.Struct({ pid: S.Int, address: S.String, port: S.Int })),
);
const provider = "yuanheng-managed";
export type Gateway = Omit<McodeRuntimeStatus, "managedInstances">;

async function executable(paths: readonly (string | undefined)[]) {
  for (const path of paths) {
    if (!path) continue;
    try {
      await NodeFSP.access(path, NodeFS.constants.X_OK);
      if ((await NodeFSP.stat(path)).isFile()) return path;
    } catch {
      continue;
    }
  }
  return null;
}

export function codexConfig(origin: string, model?: string) {
  return [
    'service_tier = "default"',
    'model_provider = "custom"',
    ...(model ? ["model = " + JSON.stringify(model)] : []),
    "[model_providers.custom]",
    'name = "Mcode"',
    "base_url = " + JSON.stringify(origin + "/v1"),
    'wire_api = "responses"',
    "requires_openai_auth = true",
    "request_max_retries = 0",
    "stream_max_retries = 0",
    "",
  ].join("\n");
}

async function seed(
  dir: string,
  binary: string,
  env: NodeJS.ProcessEnv,
  token: string,
  status: McodePlatformStatus,
) {
  const dbPath = NodePath.join(dir, "yuanheng-switch.db");
  if (!(await NodeFSP.stat(dbPath).catch(() => null))) {
    // status initializes the native schema even when no daemon is listening.
    await NodeUtil.promisify(NodeChildProcess.execFile)(binary, ["status", "--config-dir", dir], {
      env,
      timeout: 4000,
      killSignal: "SIGKILL",
    }).catch(() => undefined);
  }
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout=2000; BEGIN IMMEDIATE");
    db.exec("UPDATE proxy_config SET listen_address='127.0.0.1', listen_port=0");
    const query =
      db.prepare(`INSERT INTO providers(id,app_type,name,category,settings_config,meta,is_current)
      VALUES(?,?,'Mcode','managed',?,?,1) ON CONFLICT(id,app_type) DO UPDATE SET
      settings_config=excluded.settings_config,meta=excluded.meta,is_current=1`);
    const origin = status.baseUrl;
    const visible = status.models.filter(
      (m) => !status.selectedFilterGroup || m.groups.includes(status.selectedFilterGroup),
    );
    const claude = {
      modelPicker: {
        replaceBuiltInOptions: true,
        options: visible.map((m) => ({ model: m.id, label: m.id })),
      },
      env: { ANTHROPIC_BASE_URL: origin, ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_API_KEY: "" },
    };
    query.run(
      provider,
      "claude",
      JSON.stringify(claude),
      JSON.stringify({ apiFormat: "anthropic", apiKeyField: "ANTHROPIC_AUTH_TOKEN" }),
    );
    const tierRows = visible.map((m) => ({
      model: m.id,
      apiFormat: m.apiFormat,
      serviceTiers: (m.serviceTiers ?? [])
        .filter((id) => id === "priority" || id === "ultrafast")
        .map((id) => ({
          id,
          name: id === "priority" ? "Fast ×2" : "UltraFast ×6",
          description: id === "priority" ? "2×" : "6×",
        })),
    }));
    const group = status.selectedFilterGroup ?? status.sharedTokenStatus.primaryGroup;
    query.run(
      provider,
      "codex",
      JSON.stringify({
        auth: { OPENAI_API_KEY: token },
        config: codexConfig(origin),
        yuanhengServiceTiersSchema: 1,
        yuanhengServiceTiers: {
          owner: status.userId,
          group,
          models: Object.fromEntries(tierRows.map((row) => [row.model, row.serviceTiers])),
        },
        modelCatalog: { models: tierRows },
      }),
      JSON.stringify({ apiFormat: "openai_responses" }),
    );
    db.prepare("UPDATE providers SET notes=? WHERE id=? AND app_type='codex'").run(
      group ? "group=" + group : null,
      provider,
    );
    db.prepare(
      "INSERT OR REPLACE INTO settings(key,value) VALUES('yuanheng_connection_cache',?)",
    ).run(JSON.stringify({ userId: status.userId }));
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  const settings = JSON.stringify({
    currentProviderClaude: provider,
    currentProviderCodex: provider,
  });
  await privateWrite(NodePath.join(dir, "settings.json"), settings);
  // Native device settings are still loaded from HOME/.yuanheng-switch.
  const device = NodePath.join(dir, ".yuanheng-switch");
  await NodeFSP.mkdir(device, { recursive: true, mode: 0o700 });
  await privateWrite(NodePath.join(device, "settings.json"), settings);
}

export function createCoreSidecar(
  state: string,
  home: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  request: typeof globalThis.fetch,
  resources?: string,
  onExit?: () => void,
  hasManagedCodex?: () => Promise<boolean>,
) {
  const dir = NodePath.join(state, "mcode", "yuanheng-core");
  const childEnv = {
    PATH: env.PATH,
    SystemRoot: env.SystemRoot,
    TEMP: env.TEMP,
    TMPDIR: env.TMPDIR,
    HOME: dir,
    USERPROFILE: dir,
  };
  const pathApi = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const pathValue =
    platform === "win32"
      ? Object.entries(env).findLast(([key]) => key.toUpperCase() === "PATH")?.[1]
      : env.PATH;
  const directories = (pathValue ?? "").split(pathApi.delimiter).filter(Boolean);
  const paths = (name: string) => directories.map((p) => pathApi.join(p, name));
  const resourcesDir = env.MCODE_RESOURCES_PATH ?? resources;
  const filename = platform === "win32" ? "yuanheng-core.exe" : "yuanheng-core";
  const discover = () =>
    executable([
      env.MCODE_YUANHENG_CORE_BIN,
      resourcesDir && NodePath.join(resourcesDir, "bin", filename),
      NodePath.join(state, "bin", filename),
      NodePath.join(home, ".mcode", "bin", filename),
      ...paths(filename),
    ]);
  let child: ReturnType<typeof NodeChildProcess.spawn> | undefined;
  let closed: Promise<void> | undefined;
  let readRoute: (() => Promise<string>) | undefined;
  const alive = () => !!child?.pid && child.exitCode === null && child.signalCode === null;
  async function stop() {
    readRoute = undefined;
    if (alive() && child) {
      child.kill("SIGTERM");
      await Promise.race([closed, NodeTimersPromises.setTimeout(500, undefined, { ref: false })]);
      if (alive()) child.kill("SIGKILL");
    }
    await closed;
    child = undefined;
    closed = undefined;
  }
  const sync = async (status: McodePlatformStatus, token: string | null): Promise<Gateway> => {
    const binary = await discover();
    const directRoute = status.routePreference === "auto" ? routes.relay : status.routePreference;
    const direct: Gateway = {
      effectiveGatewayMode: "direct",
      sidecarBinaryAvailable: !!binary,
      sidecarHealthy: false,
      gatewayEndpoint: token ? "https://" + directRoute : null,
      activeRoute: token ? directRoute : null,
    };
    if (token && binary && status.gatewayMode === "sidecar") {
      try {
        await managedDirectory(state, dir, true);
        await seed(dir, binary, childEnv, token, status);
        if (!alive()) {
          child = NodeChildProcess.spawn(binary, ["run", "--config-dir", dir], {
            env: childEnv,
            stdio: "ignore",
          });
          const owned = child;
          closed = new Promise((resolve) => {
            owned.on("error", () => {});
            owned.once("close", () => {
              resolve();
              if (child === owned && readRoute) onExit?.();
            });
          });
        }
        for (let attempt = 0; attempt < 80 && alive(); attempt++) {
          const runtime = await NodeFSP.readFile(NodePath.join(dir, "core", "runtime.json"), "utf8")
            .then(readRuntime)
            .catch(() => null);
          if (
            runtime?.pid !== child?.pid ||
            runtime?.address !== "127.0.0.1" ||
            !Number.isInteger(runtime?.port)
          ) {
            await NodeTimersPromises.setTimeout(100);
            continue;
          }
          const endpoint = "http://127.0.0.1:" + runtime.port;
          const admin = (
            await NodeFSP.readFile(NodePath.join(dir, "core", "admin.token"), "utf8")
          ).trim();
          const call = async (action: string, method = "GET", body?: unknown) => {
            const reply = await request(endpoint + "/__yuanheng/core/" + action, {
              method,
              headers: { authorization: "Bearer " + admin, "content-type": "application/json" },
              redirect: "error",
              signal: AbortSignal.timeout(2000),
              ...(body ? { body: JSON.stringify(body) } : {}),
            });
            if (!reply.ok) throw new Error("Core admin request failed.");
            return reply;
          };
          const info = readInfo(await (await call("info")).json());
          if (info.pid !== child?.pid || info.configDir !== dir)
            throw new Error("Wrong core instance.");
          await (await call("reload", "POST")).arrayBuffer();
          let current = readRoutes(await (await call("routes")).json());
          const fixedRouteId =
            Object.entries(routes).find(([, host]) => host === status.routePreference)?.[0] ??
            "primary";
          const mode = status.routePreference === "auto" ? "auto" : "fixed";
          if (
            current.policy.mode !== mode ||
            (mode === "fixed" && current.policy.fixedRouteId !== fixedRouteId)
          ) {
            current = readRoutes(
              await (
                await call("routes/policy", "POST", {
                  policy: { mode, fixedRouteId },
                  revision: current.revision,
                })
              ).json(),
            );
          }
          readRoute = async () =>
            routes[readRoutes(await (await call("routes")).json()).selectedRouteId];
          return {
            ...direct,
            effectiveGatewayMode: "sidecar",
            sidecarHealthy: true,
            gatewayEndpoint: endpoint,
            activeRoute: routes[current.selectedRouteId],
          };
        }
      } catch {
        /* The caller can still use the same account over HTTPS. */
      }
    }
    await stop();
    if (await managedDirectory(state, NodePath.dirname(dir), false))
      await NodeFSP.rm(dir, { recursive: true, force: true });
    return direct;
  };
  return {
    sync,
    stop,
    alive,
    activeRoute: async () => (readRoute ? readRoute().catch(() => null) : null),
    cliInstalled: async (name: "claude" | "codex") => {
      const folders = new Set([
        ...directories,
        ...vendorCliInstallDirectories({ platform, home, env }),
      ]);
      const extensions = platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
      const candidates = [...folders].flatMap((folder) =>
        extensions.map((ext) => pathApi.join(folder, name + ext)),
      );
      if (await executable(candidates)) return true;
      return name === "codex" && (await hasManagedCodex?.()) === true;
    },
  };
}

const make = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const resources =
    env.MCODE_SERVER_RESOURCES_DIR ??
    ("resourcesPath" in process && typeof process.resourcesPath === "string"
      ? process.resourcesPath
      : undefined);
  const exits = yield* Queue.sliding<void>(1);
  const installation = yield* CodexInstallation;
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const hasManagedCodex = Effect.isSuccess(installation.resolve("managed"));
  const sidecar = createCoreSidecar(
    (yield* ServerConfig).stateDir,
    yield* HostProcess.HomeDirectory,
    env,
    yield* HostProcess.Platform,
    yield* FetchHttpClient.Fetch,
    resources,
    () => Queue.offerUnsafe(exits, undefined),
    () => run(hasManagedCodex),
  );
  yield* Effect.addFinalizer(() => Effect.promise(sidecar.stop));
  return { ...sidecar, unexpectedExit: Queue.take(exits) };
});
export class YuanhengCoreSidecar extends Context.Service<
  YuanhengCoreSidecar,
  Effect.Success<typeof make>
>()("t3/mcode/YuanhengCoreSidecar") {}
export const layer = Layer.effect(YuanhengCoreSidecar, make);
