import { expect, it } from "@effect/vitest";
import {
  ProviderInstanceId,
  ProviderSessionId,
  ProviderDriverKind,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { guardServiceTiers } from "./serviceTierGuard.ts";

it.effect("rejects stale or legacy paid selections before opening a Codex session", () =>
  Effect.gen(function* () {
    const instanceId = ProviderInstanceId.make("meta-codex");
    let calls = 0;
    const adapter = guardServiceTiers(
      {
        driver: ProviderDriverKind.make("codex"),
        instanceId,
        openSession: () => {
          calls++;
          return Effect.never;
        },
        getCapabilities: () => Effect.never,
        planSelectionTransition: () => Effect.never,
      },
      [],
    );
    for (const options of [
      [{ id: "serviceTier", value: "priority" }],
      [{ id: "fastMode", value: true }],
    ] satisfies ModelSelection["options"][]) {
      const result = yield* Effect.flip(
        adapter.openSession({
          threadId: ThreadId.make("thread"),
          providerSessionId: ProviderSessionId.make("session"),
          modelSelection: { instanceId, model: "gpt-test", options },
          runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: null },
        }),
      );
      expect(result._tag).toBe("ProviderAdapterProtocolError");
    }
    expect(calls).toBe(0);
  }).pipe(Effect.scoped),
);
