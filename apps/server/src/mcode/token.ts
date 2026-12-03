import { fail, list, object, string, type Request, type Session } from "./upstream.ts";
const name = "元衡桌面端 - 统一令牌";
async function find(request: Request, session: Session, saved: number | null) {
  const seen = new Set<number>();
  let total: number | undefined;
  let remembered: Record<string, unknown> | undefined;
  const named: Record<string, unknown>[] = [];
  for (let page = 1; page <= 100; page++) {
    const data = object((await request("/api/token/?p=" + page + "&size=100", session)).body.data);
    if (data.total !== undefined) {
      if (
        typeof data.total !== "number" ||
        !Number.isSafeInteger(data.total) ||
        data.total < 0 ||
        (total !== undefined && total !== data.total)
      )
        return fail("Token list changed during pagination.");
      total = data.total;
    }
    const items = list(data.items);
    if (items.length > 100) return fail("Invalid token page.");
    for (const item of items) {
      const row = object(item);
      const id = row.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || seen.has(id))
        return fail("Invalid or repeated token ID.");
      seen.add(id);
      if (id === saved) remembered = row;
      if (row.name === name) named.push(row);
    }
    if (items.length < 100) {
      if (total !== undefined && seen.size !== total) return fail("Incomplete token list.");
      if (remembered) return remembered;
      if (named.length > 1) return fail("Multiple tokens have the canonical name.");
      return named[0];
    }
  }
  return fail("Token list exceeds pagination limit.");
}

export async function resolveToken(
  request: Request,
  session: Session,
  groups: readonly string[],
  preferred: string,
  saved: number | null,
  repair: boolean,
  now: number,
  creation: { pending: boolean; mark: () => Promise<void> },
) {
  let row = await find(request, session, saved);
  if (!row) {
    if (saved !== null && !repair)
      return {
        state: "missing",
        tokenId: saved,
        primaryGroup: null,
        routedGroups: [],
        key: null,
      } as const;
    if (creation.pending) return fail("Previous token creation is unconfirmed.");
    const routed = [...new Set(groups.filter((g) => g !== "auto"))].sort();
    if (!routed.length || routed.length > 100) return fail("No valid token routing scope.");
    const i = routed.indexOf(preferred);
    if (i > 0) {
      routed.splice(i, 1);
      routed.unshift(preferred);
    }
    await creation.mark();
    await request("/api/token/", session, {
      name,
      expired_time: -1,
      remain_quota: 0,
      unlimited_quota: true,
      model_limits_enabled: false,
      group: routed[0],
      routing_config: JSON.stringify({ groups: routed }),
    });
    row = await find(request, session, null);
    if (!row) return fail("Token creation not yet confirmed.");
  }
  const tokenId = Number(row.id);
  let routes: unknown;
  try {
    routes = object(JSON.parse(string(row.routing_config))).groups;
  } catch {
    routes = null;
  }
  const routedGroups = Array.isArray(routes)
    ? routes.filter(
        (g): g is string => typeof g === "string" && g.length > 0 && g.trim() === g && g !== "auto",
      )
    : [];
  if (
    row.status !== 1 ||
    (Number(row.expired_time) > 0 && Number(row.expired_time) <= now / 1000) ||
    (row.unlimited_quota !== true && !(Number(row.remain_quota) > 0)) ||
    !Array.isArray(routes) ||
    routes.length !== routedGroups.length ||
    !routedGroups.length ||
    routedGroups.length > 100 ||
    new Set(routedGroups).size !== routedGroups.length ||
    routedGroups[0] !== row.group
  )
    return { state: "invalid", tokenId, primaryGroup: null, routedGroups: [], key: null } as const;
  const raw = string(
    object((await request("/api/token/" + tokenId + "/key", session)).body.data).key,
  ).trim();
  if (raw.length > 4096 || /\s|\*/.test(raw) || raw === "sk-")
    return fail("Invalid upstream API key.");
  const key = raw.startsWith("sk-") ? raw : "sk-" + raw;
  if (repair || (saved !== null && saved !== tokenId)) {
    const available = list((await request("/v1/models", undefined, undefined, key)).body.data);
    if (
      !available.some(
        (item) => typeof object(item).id === "string" && String(object(item).id).trim(),
      )
    )
      return fail("Token has no usable model catalog.");
  }
  return {
    state: "ready",
    tokenId,
    primaryGroup: routedGroups[0]!,
    routedGroups,
    key,
  } as const;
}
