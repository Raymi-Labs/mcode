import { MCODE_MARK } from "@t3tools/shared/mcodeBrand";
import type { SVGProps } from "react";

export function McodeMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox={MCODE_MARK.viewBox} fill="currentColor" {...props}>
      <path d={MCODE_MARK.path} />
    </svg>
  );
}

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="24 26 303 74" fill="currentColor" {...props}>
      <path d={MCODE_MARK.path} />
      <path d="M157 54L147 60Q143 54 137 54C129 54 124 60 124 70S129 86 137 86Q144 86 148 79L158 85Q151 97 137 97C121 97 111 86 111 70S121 43 137 43Q151 43 157 54Z" />
      <path
        fillRule="evenodd"
        d="M187 43C203 43 213 54 213 70S203 97 187 97S161 86 161 70S171 43 187 43ZM187 54C179 54 174 60 174 70S179 86 187 86S200 80 200 70S195 54 187 54Z"
      />
      <path
        fillRule="evenodd"
        d="M257 28H270V96H258V89Q252 97 242 97C228 97 219 86 219 70S228 43 242 43Q252 43 257 50ZM245 54C237 54 232 60 232 70S237 86 245 86S258 80 258 70S253 54 245 54Z"
      />
      <path
        fillRule="evenodd"
        d="M326 74H289Q290 87 303 87Q311 87 316 80L325 86Q318 97 302 97C286 97 276 86 276 70S286 43 302 43C318 43 326 54 326 70ZM289 65H314Q313 53 302 53Q291 53 289 65Z"
      />
    </svg>
  );
}
