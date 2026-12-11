// oxlint-disable effecttsgo/node-builtin-import -- The HTTP adapters share synchronous SHA-256 and base64url encodings for PKCE and credential namespaces.
import * as NodeCrypto from "node:crypto";
export const digest = (value: string, encoding: "hex" | "base64url") =>
  NodeCrypto.createHash("sha256").update(value).digest(encoding);
export const nonce = () => NodeCrypto.randomBytes(32).toString("base64url");
export const uuid = NodeCrypto.randomUUID;
