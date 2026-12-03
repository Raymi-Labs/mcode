import { createMcodePlatform } from "@t3tools/client-runtime/mcode/platform";
import * as Effect from "effect/Effect";
import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "./server";

export const mcode = createMcodePlatform(connectionAtomRuntime, (registry, environmentId) =>
  serverEnvironment.refreshProviders
    .run(registry, { environmentId, input: { fresh: true } })
    .pipe(Effect.ignore),
);
