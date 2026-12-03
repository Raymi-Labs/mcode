import { expect, it } from "@effect/vitest";
import { httpRequest } from "./upstream.ts";
it("sends the upstream session headers and extracts only the session cookie", async () => {
  const request = httpRequest("https://platform.invalid", async (url, init) => {
    expect(String(url)).toBe("https://platform.invalid/api/user/login/2fa");
    expect(init?.redirect).toBe("error");
    const headers = new Headers(init?.headers);
    expect(headers.get("cookie")).toBe("session=pending-cookie");
    expect(headers.get("new-api-user")).toBe("321");
    expect(init?.body).toBe('{"code":"123456"}');
    const response = Response.json({ success: true, data: { id: 321 } });
    response.headers.append("set-cookie", "unrelated=x; Path=/");
    response.headers.append("set-cookie", "session=rotated; HttpOnly");
    return response;
  });
  expect(
    (
      await request(
        "/api/user/login/2fa",
        { cookie: "pending-cookie", userId: "321" },
        { code: "123456" },
      )
    ).cookie,
  ).toBe("rotated");
});
it("limits streamed browser responses without Content-Length and recognizes bodyless expiry", async () => {
  const overflow = httpRequest(
    "https://platform.invalid",
    async () => new Response(new Uint8Array(65537)),
  );
  await expect(overflow("/api/desktop-auth/capabilities")).rejects.toThrow(/too large/);
  const expired = httpRequest(
    "https://platform.invalid",
    async () => new Response(null, { status: 410 }),
  );
  expect((await expired("/api/desktop-auth/exchange", undefined, {})).expired).toBe(true);
});
