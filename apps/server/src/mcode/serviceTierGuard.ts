import type { ModelCapabilities, ModelSelection } from "@t3tools/contracts";
import {
  ProviderAdapterProtocolError,
  type ProviderAdapterV2,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import { getCodexServiceTierOptionValue } from "../codexModelOptions.ts";

export function guardServiceTiers(
  adapter: ProviderAdapterV2["Service"],
  models: readonly { slug: string; capabilities?: ModelCapabilities | null | undefined }[],
): ProviderAdapterV2["Service"] {
  const guard =
    <I extends { readonly modelSelection?: ModelSelection }, A, E, R>(
      action: (input: I) => Effect.Effect<A, E, R>,
    ) =>
    (input: I) => {
      const selection = input.modelSelection;
      const tier = getCodexServiceTierOptionValue(selection);
      if (selection && tier && tier !== "default") {
        const descriptor = models
          .find((m) => m.slug === selection.model)
          ?.capabilities?.optionDescriptors?.find((o) => o.id === "serviceTier");
        if (
          descriptor?.type !== "select" ||
          !descriptor.options.some((o) => o.id === tier) ||
          (tier !== "priority" && tier !== "ultrafast")
        )
          return Effect.fail(
            new ProviderAdapterProtocolError({
              driver: adapter.driver,
              detail: "This service tier is unavailable for the selected Mcode model and group.",
            }),
          );
      }
      return action(input);
    };
  return {
    ...adapter,
    openSession: guard((input) =>
      adapter.openSession(input).pipe(
        Effect.map((session) => ({
          ...session,
          startTurn: guard(session.startTurn),
          ...(session.resumeTurn && { resumeTurn: guard(session.resumeTurn) }),
          ...(session.compactThread && { compactThread: guard(session.compactThread) }),
          ...(session.applyModelSelection && {
            applyModelSelection: guard(session.applyModelSelection),
          }),
        })),
      ),
    ),
  };
}
