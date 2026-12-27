import { MCODE_MARK } from "@t3tools/shared/mcodeBrand";

/** The Mcode mark, in the 24 29 80 68 view box. Shared with canvas renderers. */
export const T3_WORDMARK_VIEWBOX = {
  x: 24,
  y: 29,
  width: 80,
  height: 68,
} as const;

export const T3_WORDMARK_PATH = MCODE_MARK.path;
