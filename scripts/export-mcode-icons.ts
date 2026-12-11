// oxlint-disable-next-line effecttsgo/node-builtin-import -- Standalone asset generator reads and verifies exact PNG and ICO bytes.
import * as NodeFSP from "node:fs/promises";
import sharp from "sharp";

import { BRAND_ASSET_PATHS, DEVELOPMENT_PUBLIC_ICON_OVERRIDES } from "./lib/brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const check = process.argv.includes("--check");
const root = new URL("../", import.meta.url);
const emit = async (path: string, data: Buffer) => {
  const file = new URL(path, root);
  if (!check) await NodeFSP.writeFile(file, data);
  else if (!(await NodeFSP.readFile(file)).equals(data)) throw new Error(`Stale icon: ${path}`);
};

for (const channel of ["development", "production", "nightly"] as const) {
  const project = BRAND_ASSET_PATHS[`${channel}IconComposerProject`];
  const mark = await NodeFSP.readFile(new URL(`${project}/Assets/text.svg`, root), "utf8");
  const svg = Buffer.from(
    mark.replace("<path ", '<rect width="128" height="128" rx="26" fill="#0c171b"/><path '),
  );
  const png = (size: number) => sharp(svg, { density: 720 }).resize(size, size).png().toBuffer();
  const ico = encodePngIco(
    await Promise.all(
      WINDOWS_ICON_SIZES.map(async (size) => ({ size, contents: await png(size) })),
    ),
  );
  for (const [name, path] of Object.entries(BRAND_ASSET_PATHS)) {
    if (!name.startsWith(channel) || path === project) continue;
    const size = Number(path.match(/-(\d+)(?:x\d+)?\.png$/)?.[1]);
    await emit(path, path.endsWith(".ico") ? ico : await png(size));
  }
}

for (const { sourceRelativePath, targetRelativePath } of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
  await emit(targetRelativePath, await NodeFSP.readFile(new URL(sourceRelativePath, root)));
}
