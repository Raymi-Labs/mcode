/**
 * Errors from a managed engine that a new user cannot act on from the raw text alone. Detection
 * stays on the English or upstream text the server forwards; only the advice is translated.
 */
export type McodeErrorHintKind = "cli_missing" | "openai_direct_auth" | "insufficient_quota";

export function classifyMcodeErrorHint(text: string | null | undefined): McodeErrorHintKind | null {
  if (!text) return null;
  if (/用户额度不足|insufficient_user_quota/i.test(text)) return "insufficient_quota";
  if (/api\.openai\.com/i.test(text) && /invalid_api_key|\b401\b/.test(text)) {
    return "openai_direct_auth";
  }
  if (/Could not start Codex CLI|was not found on PATH/i.test(text)) return "cli_missing";
  return null;
}

// Each failure text refreshes the balance once per session, so a banner that re-renders or
// reappears with the same upstream error can never loop on the platform.
const refreshedQuotaErrors = new Set<string>();

export function claimMcodeQuotaRefresh(key: string): boolean {
  if (refreshedQuotaErrors.has(key)) return false;
  refreshedQuotaErrors.add(key);
  return true;
}
