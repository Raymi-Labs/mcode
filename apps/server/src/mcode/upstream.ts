import { McodePlatformError } from "@t3tools/contracts";

export function fail(message: string): never {
  throw new McodePlatformError({ message });
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail("Invalid platform response.");
  return value as Record<string, unknown>;
}
export function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) return fail("Invalid platform list.");
  return value;
}
export function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return fail("Missing platform field.");
  return value;
}
export interface Session {
  cookie: string;
  userId?: string;
}
export interface Reply {
  body: Record<string, unknown>;
  cookie?: string;
  expired?: boolean;
}
export type Request = (
  path: string,
  session?: Session,
  body?: Record<string, unknown>,
  bearer?: string,
) => Promise<Reply>;

export function httpRequest(origin: string, send: typeof globalThis.fetch): Request {
  return async (path, session, body, bearer) => {
    const headers = new Headers({ Accept: "application/json" });
    if (session) {
      headers.set("Cookie", "session=" + session.cookie);
      if (session.userId) headers.set("New-Api-User", session.userId);
    }
    if (bearer) headers.set("Authorization", "Bearer " + bearer);
    if (body) headers.set("Content-Type", "application/json");
    const response = await send(new URL(path, origin), {
      method: body ? "POST" : "GET",
      headers,
      ...(body && { body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const limit = path.startsWith("/api/desktop-auth/") ? 65536 : 8 * 1024 * 1024;
    const reader = response.body?.getReader();

    try {
      if (response.status === 410 && path === "/api/desktop-auth/exchange")
        return { expired: true, body: {} };
      if (!response.ok) return fail("Platform request failed (HTTP " + response.status + ").");
      if (Number(response.headers.get("content-length")) > limit)
        return fail("Platform response too large.");
      if (!reader) return fail("Empty platform response.");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) return fail("Platform response too large.");
        chunks.push(value);
      }
      const json = object(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (
        json.success === false ||
        ((body || path.startsWith("/api/desktop-auth/")) && json.success !== true)
      )
        return fail("Platform rejected the request.");
      const cookie = response.headers
        .getSetCookie()
        .map((v) => /^session=([^;\s]+)/.exec(v)?.[1])
        .find(Boolean);
      return { body: json, ...(cookie && { cookie }) };
    } finally {
      await reader?.cancel();
    }
  };
}
