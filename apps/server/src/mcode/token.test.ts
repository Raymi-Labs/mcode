import { expect, it } from "@effect/vitest";
import { resolveToken } from "./token.ts";
import { type Request } from "./upstream.ts";
const canonical = {
  id: 150,
  name: "元衡桌面端 - 统一令牌",
  status: 1,
  unlimited_quota: true,
  group: "custom",
  routing_config: '{"groups":["custom","fallback"]}',
};
const options = { pending: false, mark: async () => {} };
function pages(rows: readonly Record<string, unknown>[], total = rows.length): Request {
  return async (path) => {
    if (path === "/v1/models") return { body: { data: [{ id: "test" }] } };
    if (path === "/api/token/150/key") return { body: { data: { key: "from-server" } } };
    const page = Number(new URL(path, "https://test.invalid").searchParams.get("p"));
    if (!page) throw Error("Unexpected mutation");
    return { body: { data: { items: rows.slice((page - 1) * 100, page * 100), total } } };
  };
}
const ensure = (r: Request, id: number | null = null, repair = false) =>
  resolveToken(
    r,
    { cookie: "test", userId: "1" },
    ["auto", "basic", "pro"],
    "pro",
    id,
    repair,
    1000,
    options,
  );
it("reads all pages and adopts saved identities even after rename", async () => {
  const first = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, name: "other" }));
  const result = await ensure(pages([...first, { ...canonical, name: "renamed" }]), 150);
  expect(result.key).toBe("sk-from-server");
  expect(result.routedGroups).toEqual(["custom", "fallback"]);
});
it("refuses duplicate names, overlapping pages and truncated lists before creating", async () => {
  await expect(ensure(pages([canonical, { ...canonical, id: 151 }]))).rejects.toThrow(/Multiple/);
  await expect(ensure(pages([canonical, canonical]))).rejects.toThrow(/repeated/);
  await expect(ensure(pages([], 1))).rejects.toThrow(/Incomplete/);
});
it("reports invalid or deleted tokens and creates a deleted token only on explicit repair", async () => {
  expect((await ensure(pages([{ ...canonical, status: 2 }]), 150)).state).toBe("invalid");
  expect(await ensure(pages([]), 150)).toMatchObject({
    state: "missing",
    reason: "deleted",
    key: null,
  });
  const rows: Record<string, unknown>[] = [];
  let created = 0;
  const server: Request = async (path, session, body) => {
    if (path === "/api/token/") {
      created++;
      rows.push({ ...body, id: 150, status: 1 });
      return { body: { success: true } };
    }
    return pages(rows)(path, session);
  };
  const repaired = await ensure(server, 150, true);
  expect(repaired.routedGroups).toEqual(["pro", "basic"]);
  expect(repaired.key).toBe("sk-from-server");
  await ensure(server);
  expect(created).toBe(1);
});

it.each([
  [{ status: 2 }, "disabled"],
  [{ status: 3 }, "expired"],
  [{ expired_time: 1 }, "expired"],
  [{ status: 4 }, "quota_exhausted"],
  [{ unlimited_quota: false, remain_quota: 0 }, "quota_exhausted"],
  [{ routing_config: "{}" }, "invalid_routing"],
  [{ group: "wrong" }, "invalid_routing"],
] as const)("reports %o as %s without mutating the token on repair", async (fields, reason) => {
  const result = await ensure(pages([{ ...canonical, ...fields }]), 150, true);
  expect(result).toMatchObject({ state: "invalid", reason, tokenId: 150, key: null });
});

it("revokes the cached key when the platform only returns a masked value", async () => {
  const listTokens = pages([canonical]);
  const result = await ensure(
    (path, session) =>
      path.endsWith("/key")
        ? Promise.resolve({ body: { data: { key: "sk-***" } } })
        : listTokens(path, session),
    150,
    true,
  );
  expect(result).toMatchObject({
    state: "invalid",
    reason: "key_unavailable",
    tokenId: 150,
    key: null,
  });
});
