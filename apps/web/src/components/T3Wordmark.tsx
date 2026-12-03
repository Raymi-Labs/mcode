import { MCODE_BRAND } from "@t3tools/shared/mcodeBrand";
import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 104 28" fill="currentColor" {...props}>
      <path d="M1 25V3h5l7 10 7-10h5v22h-5V12l-7 10-7-10v13z" />
      <text x="30" y="23" fontFamily="system-ui, sans-serif" fontWeight="650" fontSize="23">
        {MCODE_BRAND.shortName}
      </text>
    </svg>
  );
}
