import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";

it.each([
  { vendor: "OpenAI", slug: "gpt-5", installed: true, host: "meta-codex" },
  { vendor: "DeepSeek", slug: "deepseek-chat", installed: true, host: "meta-claude" },
  { vendor: "OpenAI", slug: "gpt-5", installed: false, host: "meta-claude" },
])(
  "routes $slug to $host with Codex installed=$installed",
  async ({ vendor, slug, installed, host }) => {
    const claude = ProviderInstanceId.make("meta-claude");
    const entries = deriveProviderInstanceEntries(
      [claude, ProviderInstanceId.make("meta-codex")].map((id) => ({
        instanceId: id,
        driver: ProviderDriverKind.make(id === claude ? "claudeAgent" : "codex"),
        enabled: true,
        installed: id === claude || installed,
        version: null,
        status: id === claude || installed ? "ready" : "error",
        auth: { status: "authenticated" },
        checkedAt: "2026-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      })),
    );
    const gpt = { slug: "gpt-5", name: "GPT-5", subProvider: "OpenAI" };
    const options = new Map(
      entries.map((entry) => [
        entry.instanceId,
        entry.instanceId === claude
          ? [gpt, { slug: "deepseek-chat", name: "DeepSeek Chat", subProvider: "DeepSeek" }]
          : [gpt],
      ]),
    );
    const select = vi.fn();
    await using screen = await render(
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={claude}
        model="deepseek-chat"
        triggerAriaLabel="Choose model"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={options}
        onInstanceModelChange={select}
      />,
    );
    await screen.getByRole("button", { name: "Choose model" }).click();
    await expect
      .element(page.getByRole("button", { name: "Mcode All Models" }))
      .toHaveAttribute("aria-pressed", "true");
    const section = page.getByRole("option", { name: new RegExp(vendor + " 1 model") });
    await expect.element(section).toBeVisible();
    if (section.element().getAttribute("aria-expanded") === "false") await section.click();
    await page.getByRole("option", { name: slug === "gpt-5" ? /GPT-5/ : /Chat/i }).click();
    expect(select).toHaveBeenCalledWith(host, slug);
  },
);
