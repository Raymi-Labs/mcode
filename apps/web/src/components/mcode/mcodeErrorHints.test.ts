import { describe, expect, it } from "vite-plus/test";
import { claimMcodeQuotaRefresh, classifyMcodeErrorHint } from "./mcodeErrorHints";

describe("classifyMcodeErrorHint", () => {
  it("recognizes the managed-engine failures a user can fix", () => {
    expect(classifyMcodeErrorHint("Could not start Codex CLI.")).toBe("cli_missing");
    expect(classifyMcodeErrorHint("Codex CLI (`codex`) was not found on PATH.")).toBe(
      "cli_missing",
    );
    expect(
      classifyMcodeErrorHint(
        'unexpected status 401 Unauthorized: {"error":{"code":"invalid_api_key"}}, url: https://api.openai.com/v1/responses',
      ),
    ).toBe("openai_direct_auth");
    expect(classifyMcodeErrorHint("403 Forbidden: 用户额度不足, 剩余额度: $0.01")).toBe(
      "insufficient_quota",
    );
  });

  it("leaves unrelated failures alone", () => {
    expect(classifyMcodeErrorHint(null)).toBeNull();
    expect(classifyMcodeErrorHint("Turn failed")).toBeNull();
    // A 401 from the Mcode gateway is not a direct OpenAI call.
    expect(classifyMcodeErrorHint("401 invalid_api_key from https://meta-api.com")).toBeNull();
    expect(classifyMcodeErrorHint("https://api.openai.com/v1/responses timed out")).toBeNull();
  });
});

describe("claimMcodeQuotaRefresh", () => {
  it("claims each failure text once", () => {
    expect(claimMcodeQuotaRefresh("env\u0000用户额度不足 unit")).toBe(true);
    expect(claimMcodeQuotaRefresh("env\u0000用户额度不足 unit")).toBe(false);
    expect(claimMcodeQuotaRefresh("other\u0000用户额度不足 unit")).toBe(true);
  });
});
