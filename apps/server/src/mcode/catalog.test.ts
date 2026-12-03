import { expect, it } from "@effect/vitest";
import { parseServiceTiers, attachServiceTiers, catalog } from "./catalog.ts";
it("joins cloud vendor IDs to authorized models and honors exact platform reasoning overrides", async () => {
  const names = [
    "gpt-9-unknown",
    "claude-opus-5",
    "gpt-6.1-sol",
    "qwen3-coder-plus",
    "gpt-image-2",
  ];
  const result = await catalog(
    async (path) => ({
      body:
        path === "/api/pricing"
          ? {
              data: [
                { model_name: names[0], vendor_id: 3 },
                { model_name: "private", vendor_id: 3 },
              ],
              vendors: [{ id: 3, name: " Cloud " }],
            }
          : path.includes("include")
            ? {
                data: names,
                reasoningCatalogVersion: 2,
                reasoningProfiles: {
                  "claude-opus-5": { supportedLevels: ["low"], defaultLevel: "low" },
                },
              }
            : { data: names },
    }),
    { cookie: "c" },
    ["basic"],
  );
  expect(result.models.map((m) => m.id)).not.toContain("private");
  expect(result.models.find((m) => m.id === names[0])).toMatchObject({
    vendorId: "3",
    vendorName: "Cloud",
    reasoningProfile: null,
    recommendedDriver: "codex",
    groups: ["basic"],
  });
  expect(result.models.find((m) => m.id === names[1])).toMatchObject({
    vendorName: "Anthropic",
    apiFormat: "anthropic",
    reasoningProfile: { supportedLevels: ["low"], defaultLevel: "low" },
  });
  expect(result.models.find((m) => m.id === names[2])?.reasoningProfile?.supportedLevels).toContain(
    "ultra",
  );
  expect(result.imageGenerationModels).toEqual(["gpt-image-2"]);
});

it("requires matching model, group, default tier and exact paid multipliers", async () => {
  const data = {
    model: "gpt-test",
    group: "g",
    managed: true,
    tiers: [
      { id: "default", multiplier: 1 },
      { id: "priority", multiplier: 2 },
    ],
  };
  const parse = (patch: Partial<typeof data>) =>
    parseServiceTiers({ success: true, data: { ...data, ...patch } }, "gpt-test", "g");
  expect(parse({})).toEqual(["default", "priority"]);
  for (const patch of [
    { model: "other" },
    { group: "other" },
    { managed: false },
    { tiers: [{ id: "priority", multiplier: 2 }] },
    { tiers: [...data.tiers, { id: "ultrafast", multiplier: 5 }] },
  ])
    expect(parse(patch)).toEqual([]);
  const result = await attachServiceTiers(
    async () => {
      throw new DOMException("Timed out", "TimeoutError");
    },
    { cookie: "c" },
    [
      {
        id: "gpt-test",
        apiFormat: "openai_responses",
        groups: ["g"],
        recommendedDriver: "codex",
        reasoningProfile: null,
        vendorId: "o",
        vendorName: "OpenAI",
        supportsImageInput: true,
        serviceTiers: ["default", "priority"],
      },
    ],
    "g",
  );
  expect(result[0]?.serviceTiers).toEqual([]);
});
