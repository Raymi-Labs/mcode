import { expect, it } from "vite-plus/test";
import { groupRatio } from "./groupRatio";
it("formats authorized group price deltas", () => {
  expect(groupRatio(0.38)).toEqual({ multiplier: "0.38×", direction: "lower", percent: 62 });
  expect(groupRatio(1)).toEqual({ multiplier: "1×", direction: "standard", percent: 0 });
  expect(groupRatio(1.2)).toEqual({ multiplier: "1.2×", direction: "higher", percent: 20 });
  for (const invalid of [null, Infinity, NaN, -1]) expect(groupRatio(invalid)).toBeNull();
});
