export function groupRatio(ratio: number | null) {
  if (ratio === null || !Number.isFinite(ratio) || ratio < 0) return null;
  const difference = Math.abs(1 - ratio) * 100;
  if (!Number.isFinite(difference)) return null;
  return {
    multiplier: String(ratio) + "×",
    direction: ratio === 1 ? "standard" : ratio < 1 ? "lower" : "higher",
    percent: difference > 0 && difference < 0.01 ? "<0.01" : Number(difference.toFixed(2)),
  } as const;
}
