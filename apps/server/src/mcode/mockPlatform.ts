import { digest, nonce } from "./platformCrypto.ts";
import { fail, string, type Request } from "./upstream.ts";
const ids = [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "gpt-6.2-astra",
  "gpt-6.1-sol",
  "gemini-4-carbon",
  "deepseek-v4-pro",
  "qwen3-coder-plus",
  "glm-5.2",
  "grok-4",
  "gpt-image-1",
];
const names = ["Anthropic", "OpenAI", "Google", "DeepSeek", "Qwen", "Zhipu", "xAI"];
const vendors = [1, 1, 2, 2, 3, 4, 5, 6, 7, 2];
export function mockRequest(): Request {
  const attempts = new Map<string, { challenge: string; provider: string; polled: boolean }>();
  const tokens = new Map<string, Record<string, unknown>>();
  const login = (username: string) => ({
    cookie: "mock." + Buffer.from(username).toString("base64url"),
    body: { data: { id: Number.parseInt(digest(username, "hex").slice(0, 8), 16) + 1 } },
  });
  return async (path, session, input, bearer) => {
    const data = (value: unknown) => ({ body: { data: value } });
    if (path === "/api/user/login") {
      const username = string(input?.username);
      string(input?.password);
      return username.endsWith("+2fa")
        ? {
            cookie: "pending." + Buffer.from(username).toString("base64url"),
            body: { data: { require_2fa: true } },
          }
        : login(username);
    }
    if (path === "/api/user/login/2fa") {
      if (!session?.cookie.startsWith("pending.") || input?.code !== "123456")
        return fail("Invalid mock verification code.");
      return login(Buffer.from(session.cookie.slice(8), "base64url").toString());
    }
    if (path === "/api/desktop-auth/capabilities")
      return data({ protocol_version: 1, providers: ["github", "google"] });
    if (path === "/api/desktop-auth/start") {
      const id = nonce();
      attempts.clear();
      attempts.set(id, {
        challenge: string(input?.challenge),
        provider: string(input?.provider),
        polled: false,
      });
      return data({ request_id: id, display_code: "A1B2C3D4", expires_in: 300 });
    }
    if (path === "/api/desktop-auth/exchange") {
      const id = string(input?.request_id);
      const a = attempts.get(id);
      if (!a || digest(string(input?.verifier), "base64url") !== a.challenge)
        return fail("Invalid browser proof.");
      if (!a.polled) {
        a.polled = true;
        return data({ status: "pending" });
      }
      attempts.delete(id);
      return login(a.provider + "-user");
    }
    if (
      path === "/v1/models" &&
      [...tokens.keys()].some((user) => bearer === "sk-mock-" + login(user).body.data.id)
    )
      return data(ids.map((id) => ({ id })));
    if (path === "/api/status")
      return {
        body: { success: true, data: { quota_display_type: "USD", quota_per_unit: 500000 } },
      };
    if (!session?.cookie.startsWith("mock.")) return fail("Mock session required.");
    const username = Buffer.from(session.cookie.slice(5), "base64url").toString();
    const { id } = login(username).body.data;
    if (session.userId !== String(id)) return fail("Wrong mock owner.");
    if (path === "/api/user/self")
      return data({ id, username, display_name: username, group: "standard", quota: 25000000 });
    const params = new URLSearchParams(path.split("?")[1]);
    if (path.startsWith("/api/data/self?"))
      return {
        body: {
          success: true,
          summary: {
            source: "retained_settlement_logs_v1",
            start_timestamp: Number(params.get("start_timestamp")),
            end_timestamp: Number(params.get("end_timestamp")),
            quota: 123456,
            requests: 17,
            tokens: 32100,
          },
        },
      };
    if (path.startsWith("/api/user/service-tiers?"))
      return {
        body: {
          success: true,
          data: {
            model: params.get("model"),
            group: params.get("group"),
            managed: true,
            tiers: [
              { id: "default", multiplier: 1 },
              { id: "priority", multiplier: 2 },
            ],
          },
        },
      };
    if (path === "/api/user/self/groups")
      return data({
        standard: { desc: "Standard", ratio: 1 },
        premium: { desc: "Premium", ratio: 1.5 },
      });
    if (path.startsWith("/api/user/models"))
      return data(path.endsWith("standard") ? ids.slice(2) : ids);
    if (path === "/api/pricing")
      return {
        body: {
          vendors: names.map((name, i) => ({ id: i + 1, name })),
          data: ids.map((model_name, i) => ({ model_name, vendor_id: vendors[i] })),
        },
      };
    if (path.startsWith("/api/token/?")) {
      const row = tokens.get(username);
      return data({ items: row ? [row] : [], total: row ? 1 : 0 });
    }
    if (path === "/api/token/" && input) {
      tokens.set(username, { ...input, status: 1, id: 1 });
      return data(true);
    }
    if (path === "/api/token/1/key" && tokens.has(username)) return data({ key: "sk-mock-" + id });
    return fail("Unsupported mock request.");
  };
}
