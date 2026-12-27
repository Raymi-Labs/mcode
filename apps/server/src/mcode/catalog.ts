import type { McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import official from "./officialReasoningProfiles.json" with { type: "json" };
import { list, object, type Request, type Session } from "./upstream.ts";
const textOnly = new Set([
  "ark-code-latest",
  "deepseek-chat",
  "deepseek-reasoner",
  "deepseek-v4-flash",
  "deepseek-v4-pro",
  "glm-5.1",
  "glm-5.2",
  "kat-coder",
  "kat-coder-pro",
  "kat-coder-pro v1",
  "kat-coder-pro v2",
  "kat-coder-pro-v1",
  "kat-coder-pro-v2",
  "ling-2.5-1t",
  "longcat-2.0",
  "longcat-flash-chat",
  "minimax-m2.7",
  "minimax-m2.7-highspeed",
  "mimo-v2.5-pro",
  "qwen3-coder-480b",
  "qwen3-coder-480b-a35b-instruct",
  "qwen3-coder-flash",
  "qwen3-coder-next",
  "qwen3-coder-plus",
  "step-3.5-flash",
  "step-3.5-flash-2603",
  "us.deepseek.r1-v1",
]);
const fallbackVendors: ReadonlyArray<readonly [RegExp, string]> = [
  [/claude/i, "Anthropic"],
  [/gpt|^o\d|codex/i, "OpenAI"],
  [/gemini/i, "Google"],
  [/deepseek/i, "DeepSeek"],
  [/qwen/i, "Qwen"],
  [/glm/i, "Zhipu"],
  [/grok/i, "xAI"],
  [/kimi|moonshot/i, "Moonshot"],
];
const levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
function profile(value: unknown, allowNull: boolean) {
  if (
    !value ||
    typeof value !== "object" ||
    !("supportedLevels" in value) ||
    !Array.isArray(value.supportedLevels)
  )
    return null;
  const names = value.supportedLevels
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().toLowerCase());
  const supportedLevels = levels.filter((l) => names.includes(l));
  const defaultLevel = "defaultLevel" in value ? value.defaultLevel : null;
  if (defaultLevel == null && allowNull) return { supportedLevels, defaultLevel: null };
  if (typeof defaultLevel !== "string" || !supportedLevels.includes(defaultLevel)) return null;
  return { supportedLevels, defaultLevel };
}
function imageInput(row: Record<string, unknown> | undefined, tail: string) {
  if (!row) return !textOnly.has(tail);
  const declared = [row.supportsImageInput, row.supportsImage, row.supports_image, row.vision].find(
    (v) => typeof v === "boolean",
  );
  if (typeof declared === "boolean") return declared;
  const nested =
    row.modalities && typeof row.modalities === "object" && "input" in row.modalities
      ? row.modalities.input
      : undefined;
  const modalities = [row.input, nested, row.input_modalities, row.inputModalities].find(
    Array.isArray,
  );
  return modalities
    ? modalities.some((v) => typeof v === "string" && v.trim().toLowerCase() === "image")
    : !textOnly.has(tail);
}
export async function catalog(request: Request, session: Session, groupIds: readonly string[]) {
  const get = async (path: string) => (await request(path, session)).body;
  const pricing = await get("/api/pricing");
  const vendors = new Map(
    list(pricing.vendors ?? [])
      .map(object)
      .filter((v) => Number(v.id) > 0 && typeof v.name === "string" && v.name.trim())
      .map((v) => [v.id, String(v.name).trim()]),
  );
  const rows = new Map(
    list(pricing.data)
      .map(object)
      .map((v) => [v.model_name, v]),
  );
  const all = await get("/api/user/models?include=reasoning_profiles");
  const authorized = new Map<string, string[]>();
  function add(names: unknown, group?: string) {
    for (const raw of list(names)) {
      if (typeof raw !== "string") continue;
      const id = raw.trim();
      if (!id || id.length > 120) continue;
      const groups = authorized.get(id) ?? [];
      if (group && !groups.includes(group)) groups.push(group);
      authorized.set(id, groups);
    }
  }
  add(all.data);
  for (const group of groupIds)
    add((await get("/api/user/models?group=" + encodeURIComponent(group))).data, group);
  const models: Array<McodePlatformStatus["models"][number]> = [];
  const imageGenerationModels: string[] = [];
  const declared = object(all.reasoningProfiles ?? {});
  const fallback: Record<string, unknown> = official.profiles;
  for (const id of [...authorized.keys()].sort()) {
    const tail =
      id
        .toLowerCase()
        .replace(/\[1m\]$/, "")
        .trim()
        .split("/")
        .at(-1) ?? id;
    if (/^(gpt-image-|dall-e-[23]$|kolors(?:-|$))/.test(tail)) {
      imageGenerationModels.push(id);
      continue;
    }
    const row = rows.get(id);
    const cloud = vendors.get(row?.vendor_id);
    const vendorName =
      cloud ?? fallbackVendors.find(([pattern]) => pattern.test(id))?.[1] ?? "Other";
    const apiFormat = /claude/i.test(id)
      ? "anthropic"
      : /^(?:gpt-(?:[5-9]|\d{2})|o\d)|codex/i.test(id)
        ? "openai_responses"
        : "openai_chat";
    models.push({
      id,
      vendorName,
      vendorId: cloud ? String(row?.vendor_id) : vendorName.toLowerCase(),
      groups: authorized.get(id) ?? [],
      apiFormat,
      recommendedDriver: apiFormat === "openai_responses" ? "codex" : "claude",
      supportsImageInput: imageInput(row, tail),
      reasoningProfile:
        profile(declared[id], all.reasoningCatalogVersion === 2) ?? profile(fallback[id], true),
    });
  }
  return { models, imageGenerationModels };
}

export function balance(raw: unknown, units: Record<string, unknown>) {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (units.quota_display_type === "TOKENS") return { amount: raw, symbol: "", rawQuota: raw };
  const kind = units.quota_display_type;
  const rate =
    kind === "CUSTOM"
      ? Number(units.custom_currency_exchange_rate)
      : kind === "CNY"
        ? Number(units.usd_exchange_rate)
        : 1;
  const symbol =
    kind === "CUSTOM"
      ? units.custom_currency_symbol
      : kind === "CNY"
        ? "¥"
        : kind === "USD"
          ? "$"
          : null;
  const unit = Number(units.quota_per_unit);
  const amount = (raw / unit) * rate;
  return typeof symbol === "string" &&
    symbol.trim() &&
    unit > 0 &&
    rate > 0 &&
    Number.isFinite(amount)
    ? { amount, symbol, rawQuota: raw }
    : null;
}

export function parseServiceTiers(body: Record<string, unknown>, model: string, group: string) {
  const data = object(body.data);
  if (
    body.success !== true ||
    data.model !== model ||
    data.group !== group ||
    data.managed !== true ||
    !Array.isArray(data.tiers)
  )
    return [];
  const multipliers = new Map([
    ["default", 1],
    ["priority", 2],
    ["ultrafast", 6],
  ]);
  const seen = new Set<string>();
  for (const row of data.tiers) {
    const tier = object(row);
    if (
      typeof tier.id !== "string" ||
      !multipliers.has(tier.id) ||
      tier.multiplier !== multipliers.get(tier.id) ||
      seen.has(tier.id)
    )
      return [];
    seen.add(tier.id);
  }
  return seen.has("default") && seen.size > 1 ? [...seen] : [];
}

export async function attachServiceTiers(
  request: Request,
  session: Session,
  models: McodePlatformStatus["models"],
  group: string | null,
) {
  const result = models.map((model) => ({ ...model, serviceTiers: [] as string[] }));
  if (!group) return result;
  const queue = result
    .filter((model) => model.apiFormat === "openai_responses" && model.groups.includes(group))
    .values();
  async function worker() {
    for (const model of queue) {
      try {
        const query = new URLSearchParams({ model: model.id, group: group! });
        model.serviceTiers = parseServiceTiers(
          (await request("/api/user/service-tiers?" + query, session)).body,
          model.id,
          group!,
        );
      } catch {
        continue;
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return result;
}
