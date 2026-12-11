// oxlint-disable effecttsgo/node-builtin-import -- Private state writes need lstat on every path component and exclusive temporary file creation.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { uuid } from "./platformCrypto.ts";

// A configured state root can itself be a symlink. Below it, never follow an old
// provider-home link into the user's personal configuration.
export async function managedDirectory(state: string, dir: string, create: boolean) {
  let parent = state;
  for (const segment of NodePath.relative(state, dir).split(NodePath.sep)) {
    parent = NodePath.join(parent, segment);
    if (create)
      await NodeFSP.mkdir(parent, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    const info = await NodeFSP.lstat(parent).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) return false;
    if (!info.isDirectory()) throw new Error("Invalid Mcode state directory.");
  }
  return true;
}

export async function privateWrite(path: string, data: string) {
  const tmp = path + "." + uuid();
  try {
    await NodeFSP.writeFile(tmp, data, { mode: 0o600, flag: "wx" });
    await NodeFSP.rename(tmp, path);
  } finally {
    await NodeFSP.rm(tmp, { force: true });
  }
}
