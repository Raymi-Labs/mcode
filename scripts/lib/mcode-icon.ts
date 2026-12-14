import { MCODE_MARK } from "@t3tools/shared/mcodeBrand";
import type { WebAssetBrand } from "./brand-assets.ts";

export const palettes = {
  production: {
    base: ["#20232B", "#12141A", "#090A0E"],
    leftWing: ["#FFFFFF", "#E4E9F2", "#BFC8D8"],
    rightWing: ["#CFD6E3", "#9AA4B8"],
    leftLeg: ["#B9C1D0", "#9099AC"],
    rightLeg: ["#A7B0C1", "#818B9E"],
    flat: ["#AAB3C4", "#949EB2", "#BEC7D8", "#F2F4F8"],
  },
  nightly: {
    base: ["#362650", "#211738", "#100B1F"],
    leftWing: ["#F5F2FF", "#E3D8FF", "#D1C4FA"],
    rightWing: ["#C3AFEF", "#9886CF"],
    leftLeg: ["#B8ABE5", "#9180C2"],
    rightLeg: ["#A592D8", "#8270B2"],
    flat: ["#B8ABE5", "#A592D8", "#C3AFEF", "#F5F2FF"],
  },
  development: {
    base: ["#163953", "#0E263D", "#081525"],
    leftWing: ["#EDF7FF", "#D4EDFF", "#A8D4F5"],
    rightWing: ["#92CCEC", "#629BC9"],
    leftLeg: ["#9ACBE9", "#6DA4CB"],
    rightLeg: ["#87BCDF", "#5A91B8"],
    flat: ["#9ACBE9", "#87BCDF", "#92CCEC", "#EDF7FF"],
  },
} as const satisfies Record<WebAssetBrand, object>;

function gradient(
  name: string,
  axis: readonly [number, number, number, number],
  colors: readonly string[],
  middle = 52,
) {
  const [x1, y1, x2, y2] = axis;
  return `<linearGradient id="${name}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" gradientUnits="userSpaceOnUse">
${colors.map((color, index) => `<stop offset="${index === 0 ? 0 : index === colors.length - 1 ? 100 : middle}%" stop-color="${color}"/>`).join("\n")}
</linearGradient>`;
}

function svg(size: number, body: string, viewBox = "0 0 128 128") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}" fill="none">
${body}
</svg>\n`;
}

export function markSvg(color: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="68" viewBox="${MCODE_MARK.viewBox}"><path fill="${color}" d="${MCODE_MARK.path}"/></svg>\n`;
}

const welcomeMarkColors = {
  dark: { ...palettes.production, edge: ["#6B768C", "#262B36"] },
  light: {
    leftWing: ["#3C414C", "#1E2129", "#0F1115"],
    rightWing: ["#2C3038", "#121419"],
    leftLeg: ["#353943", "#17191F"],
    rightLeg: ["#2D3039", "#101217"],
    edge: ["#D3D8E2", "#8F98AA"],
  },
} as const;

/** The mark layer of the mobile welcome art: 140 × 108 points at 3×, with an extruded edge. */
export function welcomeMarkSvg(scheme: keyof typeof welcomeMarkColors) {
  const colors = welcomeMarkColors[scheme];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="324" viewBox="0 0 140 108" fill="none">
<g transform="translate(70 54) scale(1.06) translate(-64 -63)">
<defs>${gradient("edge", [64, 29, 64, 100], colors.edge)}</defs>
<path d="${MCODE_MARK.path}" transform="translate(0 2.4)" fill="url(#edge)"/>
${facets(colors)}
</g>
</svg>\n`;
}

export function androidVector(square: boolean) {
  return `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${square ? 24 : 18}dp" android:height="${square ? 24 : 15}dp"
    android:viewportWidth="80" android:viewportHeight="${square ? 80 : 68}">
    <group android:translateX="-24" android:translateY="${square ? -23 : -29}">
        <path android:fillColor="#FFFFFFFF" android:pathData="${MCODE_MARK.path}" />
    </group>
</vector>\n`;
}

function smallIcon(brand: WebAssetBrand, size: number, canvas: number) {
  const { base, flat } = palettes[brand];
  if (size === 16) {
    return svg(
      canvas,
      `<rect width="16" height="16" rx="3.5" fill="${base[1]}"/>
<path fill="${flat[3]}" d="M3 11.75V4.25L5 3L8 6.5L11 3L13 4.25V11.75L11 13V7L8 10.5L5 7V13Z"/>`,
      "0 0 16 16",
    );
  }
  return svg(
    canvas,
    `<rect width="32" height="32" rx="7" fill="${base[1]}"/>
<path fill="${flat[0]}" d="M6 9.5L10 7V24.5L6 22.25Z"/>
<path fill="${flat[1]}" d="M22 7L26 9.5V22.25L22 24.5Z"/>
<path fill="${flat[2]}" d="M16 14L22 7L26 9.5L16 21.25Z"/>
<path fill="${flat[3]}" d="M10 7L16 14V21.25L6 9.5Z"/>`,
    "0 0 32 32",
  );
}

type FacetColors = Record<"leftWing" | "rightWing" | "leftLeg" | "rightLeg", readonly string[]>;

function foreground(brand: WebAssetBrand) {
  return facets(palettes[brand]);
}

function facets(colors: FacetColors) {
  return `<defs>
${gradient("wing-l", [28, 28, 66, 84], colors.leftWing, 55)}
${gradient("wing-r", [100, 28, 62, 84], colors.rightWing)}
${gradient("leg-l", [33, 36, 33, 98], colors.leftLeg)}
${gradient("leg-r", [95, 36, 95, 98], colors.rightLeg)}
</defs>
<path d="M24 38L39 29V97L24 88.5V38Z" fill="url(#leg-l)"/>
<path d="M89 29L104 38V88.5L89 97V29Z" fill="url(#leg-r)"/>
<path d="M64 57L89 29L104 38L64 85V57Z" fill="url(#wing-r)"/>
<path d="M39 29L64 57V85L24 38L39 29Z" fill="url(#wing-l)"/>`;
}

function background(brand: WebAssetBrand, fullBleed: boolean) {
  const colors = palettes[brand];
  const light = colors.leftWing[0];
  const rect = fullBleed
    ? 'width="128" height="128"'
    : 'x="2" y="2" width="124" height="124" rx="28"';
  const base = `<defs>
${gradient("bg", [64, 0, 64, 128], colors.base)}
<radialGradient id="glow" cx="64" cy="14" r="76" gradientUnits="userSpaceOnUse">
<stop offset="0%" stop-color="${light}" stop-opacity="0.06"/>
<stop offset="100%" stop-color="${light}" stop-opacity="0"/>
</radialGradient>
</defs>
<rect ${rect} fill="url(#bg)"/>
<rect ${rect} fill="url(#glow)"/>`;
  if (fullBleed) return base;
  return `${base}
<defs><linearGradient id="rim" x1="64" y1="0" x2="64" y2="128" gradientUnits="userSpaceOnUse">
<stop offset="0%" stop-color="${light}" stop-opacity="0.24"/>
<stop offset="40%" stop-color="${light}" stop-opacity="0.06"/>
<stop offset="100%" stop-color="${light}" stop-opacity="0.02"/>
</linearGradient></defs>
<rect x="2.75" y="2.75" width="122.5" height="122.5" rx="27.25" stroke="url(#rim)" stroke-width="1.5"/>`;
}

export function iconSvg(brand: WebAssetBrand, size: number, platform: "mac" | "ios" | "universal") {
  if (size < 64)
    return smallIcon(brand, size, platform === "mac" ? size - 2 * macInset(size) : size);
  const artwork = `${background(brand, platform === "ios")}\n${foreground(brand)}`;
  if (platform === "mac") {
    return svg(
      size,
      `<g transform="translate(100 100) scale(${824 / 124}) translate(-2 -2)">${artwork}</g>`,
      "0 0 1024 1024",
    );
  }
  return svg(size, artwork);
}

export function macInset(size: number) {
  return Math.round((size * 100) / 1024);
}

export function composerLayers(brand: WebAssetBrand) {
  return { background: svg(128, background(brand, true)), text: svg(128, foreground(brand)) };
}

export function androidLayers(brand: WebAssetBrand) {
  const adaptive = (layer: string) =>
    svg(432, `<g transform="translate(64 64) scale(0.72) translate(-64 -63)">${layer}</g>`);
  return {
    background: svg(432, background(brand, true)),
    foreground: adaptive(foreground(brand)),
    monochrome: adaptive(`<path fill="white" d="${MCODE_MARK.path}"/>`),
    notification: svg(96, `<path fill="white" d="${MCODE_MARK.path}"/>`, "24 23 80 80"),
  };
}
