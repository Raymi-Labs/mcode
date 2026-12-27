#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import sharp, { type OverlayOptions, type Sharp } from "sharp";
import { format } from "vite-plus/fmt";
import {
  BRAND_ASSET_PATHS,
  DEVELOPMENT_PUBLIC_ICON_OVERRIDES,
  type WebAssetBrand,
} from "./lib/brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";
import { duration, layers, motion } from "../packages/client-runtime/src/welcomeMotion.ts";
import {
  androidLayers,
  androidVector,
  composerLayers,
  iconSvg,
  macInset,
  markSvg,
  palettes,
  welcomeMarkSvg,
} from "./lib/mcode-icon.ts";

class IconExportError extends Schema.TaggedError<IconExportError>()("IconExportError", {
  message: Schema.String,
}) {}

const rasterize = (source: string, inset = 0) =>
  Effect.tryPromise({
    try: () => {
      const image = sharp(Buffer.from(source));
      if (inset > 0)
        image.extend({
          top: inset,
          bottom: inset,
          left: inset,
          right: inset,
          background: "transparent",
        });
      return image.png().toBuffer();
    },
    catch: (cause) => new IconExportError({ message: `Cannot render icon: ${String(cause)}` }),
  });

function composerConfig(brand: WebAssetBrand) {
  const color = palettes[brand].base[1];
  const rgb = [1, 3, 5].map((start) =>
    (Number.parseInt(color.slice(start, start + 2), 16) / 255).toFixed(5),
  );
  const config = JSON.stringify({
    fill: { solid: `srgb:${rgb.join(",")},1` },
    groups: ["text", "background"].map((layer) => ({
      layers: [
        {
          "image-name": `${layer}.svg`,
          name: layer === "text" ? "Mcode" : "Background",
          position: { scale: 8, "translation-in-points": [0, 0] },
        },
      ],
      shadow: { kind: "neutral", opacity: 0 },
      translucency: { enabled: false, value: 0.5 },
    })),
    "supported-platforms": { circles: ["watchOS"], squares: "shared" },
  });
  return Effect.promise(() => format("icon.json", config)).pipe(Effect.map(({ code }) => code));
}

const welcomeScale = 3;

/**
 * Renders one frame of the mobile welcome animation at 3× with the Mcode mark. The iOS launch
 * splash must be frame 0 exactly, because WelcomeIntro lifts the live layers off it.
 */
const welcomeFrame = Effect.fn("welcomeFrame")(function* (
  directory: string,
  mark: Uint8Array,
  background: string,
  ms: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const composites: Array<OverlayOptions> = [];
  for (const layer of layers) {
    const frame = motion(layer, ms);
    if (frame.opacity <= 0.001) continue;
    if (frame.rotation !== 0) {
      return yield* new IconExportError({ message: `Cannot render rotated ${layer.name}` });
    }
    const source =
      layer.name === "mark"
        ? mark
        : yield* fs.readFile(
            path.join(directory, `${layer.name}.${layer.name === "horizon" ? "jpg" : "png"}`),
          );
    const width = Math.round(layer.width * frame.scaleX * welcomeScale);
    const height = Math.round(layer.height * frame.scaleY * welcomeScale);
    const input = yield* Effect.tryPromise({
      try: () =>
        sharp(source)
          .ensureAlpha()
          .resize(width, height, { fit: "fill" })
          .composite([
            {
              input: Buffer.from([255, 255, 255, Math.round(255 * frame.opacity)]),
              raw: { width: 1, height: 1, channels: 4 },
              tile: true,
              blend: "dest-in",
            },
          ])
          .png()
          .toBuffer(),
      catch: (cause) =>
        new IconExportError({ message: `Cannot render ${layer.name}: ${String(cause)}` }),
    });
    composites.push({
      input,
      left: Math.round((frame.x + layer.width / 2) * welcomeScale - width / 2),
      top: Math.round((frame.y + layer.height / 2) * welcomeScale - height / 2),
    });
  }
  return sharp({
    create: { width: 640 * welcomeScale, height: 380 * welcomeScale, channels: 4, background },
  })
    .composite(composites)
    .flatten({ background });
});

const encodeWelcomeFrame = (image: Sharp, format: "png" | "jpeg") =>
  Effect.tryPromise({
    try: () => (format === "png" ? image.png() : image.jpeg({ quality: 88 })).toBuffer(),
    catch: (cause) =>
      new IconExportError({ message: `Cannot encode welcome art: ${String(cause)}` }),
  });

const androidRoot = "apps/mobile-nitro/android/app/src/main/res";
const iosRoot = "apps/mobile-nitro/ios";
const mobileRoot = "apps/mobile/assets";

export const exportMcodeIcons = Effect.fn("exportMcodeIcons")(function* (check: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const emit = Effect.fn("emitIcon")(function* (relative: string, data: string | Uint8Array) {
    const output = path.join(root, relative);
    const bytes = typeof data === "string" ? Buffer.from(data) : data;
    if (!check) return yield* fs.writeFile(output, bytes);
    if (!Buffer.from(yield* fs.readFile(output)).equals(bytes)) {
      return yield* new IconExportError({
        message: `Stale icon: ${relative}. Run vp run icons:export.`,
      });
    }
  });

  for (const brand of ["development", "nightly", "production"] as const) {
    const project = BRAND_ASSET_PATHS[`${brand}IconComposerProject`];
    const layers = composerLayers(brand);
    const config = yield* composerConfig(brand);
    const projects =
      brand === "production" ? [project, `${iosRoot}/ReactNitro/AppIcon.icon`] : [project];
    for (const directory of projects) {
      yield* emit(`${directory}/Assets/background.svg`, layers.background);
      yield* emit(`${directory}/Assets/text.svg`, layers.text);
      yield* emit(`${directory}/icon.json`, config);
    }

    const frames = yield* Effect.forEach(WINDOWS_ICON_SIZES, (size) =>
      rasterize(iconSvg(brand, size, "universal")).pipe(
        Effect.map((contents) => ({ size, contents })),
      ),
    );
    const ico = encodePngIco(frames);
    for (const [name, output] of Object.entries(BRAND_ASSET_PATHS)) {
      if (!name.startsWith(brand) || output === project) continue;
      if (output.endsWith(".ico")) {
        yield* emit(output, ico);
        continue;
      }
      const size = Number(output.match(/-(\d+)(?:x\d+)?\.png$/)?.[1]);
      const platform = output.includes("-macos-")
        ? "mac"
        : /-ios-|apple-touch/.test(output)
          ? "ios"
          : "universal";
      yield* emit(output, yield* rasterize(iconSvg(brand, size, platform)));
      if (platform === "mac") {
        for (const small of [16, 32]) {
          const source = iconSvg(brand, small, "mac");
          yield* emit(
            output.replace("1024.png", `${small}.png`),
            yield* rasterize(source, macInset(small)),
          );
        }
      }
    }

    const android = androidLayers(brand);
    const suffix = brand === "production" ? "" : brand === "development" ? "-dev" : "-nightly";
    const foreground = yield* rasterize(android.foreground);
    const background = yield* rasterize(android.background);
    yield* emit(`${mobileRoot}/android-icon-foreground${suffix}.png`, foreground);
    yield* emit(`${mobileRoot}/android-icon-background${suffix}.png`, background);
    if (brand === "production") {
      yield* emit(`${androidRoot}/drawable-nodpi/ic_launcher_foreground.png`, foreground);
      yield* emit(`${androidRoot}/drawable-nodpi/ic_launcher_background.png`, background);
      yield* emit(`${mobileRoot}/android-icon-mark.png`, yield* rasterize(android.monochrome));
      yield* emit(
        `${mobileRoot}/android-notification-icon.png`,
        yield* rasterize(android.notification),
      );
    }
  }

  yield* emit("assets/prod/logo.svg", markSvg("currentColor"));
  for (const target of [
    `${mobileRoot}/widget/T3Mark.svg`,
    `${iosRoot}/ReactNitroWidgets/Assets.xcassets/T3Mark.imageset/T3Mark.svg`,
    `${iosRoot}/ReactNitro/Assets.xcassets/T3Wordmark.imageset/wordmark.svg`,
  ])
    yield* emit(target, markSvg("black"));
  yield* emit(`${androidRoot}/drawable/ic_t3_wordmark.xml`, androidVector(false));
  for (const directory of [
    androidRoot,
    "apps/mobile/modules/t3-agent-notifications/android/src/main/res",
  ]) {
    yield* emit(`${directory}/drawable/agent_activity_mark.xml`, androidVector(true));
  }
  for (const scheme of ["dark", "light"] as const) {
    const directory = `${mobileRoot}/welcome-motion${scheme === "light" ? "/light" : ""}`;
    const mark = yield* rasterize(welcomeMarkSvg(scheme));
    yield* emit(`${directory}/mark.png`, mark);
    const background = scheme === "dark" ? "#000000" : "#ffffff";
    const splash = yield* welcomeFrame(path.join(root, directory), mark, background, 0);
    yield* emit(
      `${mobileRoot}/splash/welcome-${scheme}.png`,
      yield* encodeWelcomeFrame(splash, "png"),
    );
    if (scheme === "dark") {
      // Nitro shows this still until the layers decode, so it is the finished animation.
      const still = yield* welcomeFrame(path.join(root, directory), mark, background, duration);
      yield* emit(`${mobileRoot}/welcome.jpg`, yield* encodeWelcomeFrame(still, "jpeg"));
    }
  }
  for (const { sourceRelativePath, targetRelativePath } of DEVELOPMENT_PUBLIC_ICON_OVERRIDES) {
    yield* emit(targetRelativePath, yield* fs.readFile(path.join(root, sourceRelativePath)));
  }
});

if (import.meta.main) {
  const command = Command.make(
    "export-mcode-icons",
    { check: Flag.Boolean("check").pipe(Flag.withDefault(false)) },
    ({ check }) => exportMcodeIcons(check),
  );
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
