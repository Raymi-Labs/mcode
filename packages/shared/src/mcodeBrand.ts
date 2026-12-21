export const MCODE_MARK = {
  path: "M24 88.5V38L39 29L64 57L89 29L104 38V88.5L89 97V55.625L64 85L39 55.625V97Z",
  viewBox: "24 29 80 68",
  aspectRatio: 80 / 68,
} as const;

export const MCODE_BRAND = {
  productName: "Mcode",
  shortName: "Mcode",
  cliName: "mcode",
  appId: "com.raymilabs.mcode",
  bundleId: "com.raymilabs.mcode",
  urlScheme: "mcode",
  defaultHomeDirName: ".mcode",
  attributionNotice:
    "Mcode is an unofficial, independent product built on the MIT-licensed T3 Code open-source source code and is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.",
  features: { cloudRelayEnabled: false },
} as const;

/** Desktop shims identify themselves by path. Standalone and npm binaries keep their own name. */
export function cliNameForLauncher(launcherPath: string | undefined) {
  const file = launcherPath?.trim().split(/[\\/]/).at(-1)?.toLowerCase();
  return file === MCODE_BRAND.cliName || file === `${MCODE_BRAND.cliName}.cmd`
    ? MCODE_BRAND.cliName
    : "t3";
}
