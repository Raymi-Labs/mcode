import { MCODE_BRAND, MCODE_MARK } from "@t3tools/shared/mcodeBrand";
import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg
      accessibilityLabel={MCODE_BRAND.productName}
      height={props.height}
      width={props.height * MCODE_MARK.aspectRatio}
      viewBox={MCODE_MARK.viewBox}
    >
      <ThemedPath
        d={MCODE_MARK.path}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
