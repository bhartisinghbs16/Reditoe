/** Metro picks the .native or .web file; TypeScript reads this one. */
import type { ReactElement } from "react";
import type { PinPickerProps } from "@/components/pin-picker-common";

export declare const canPickOnMap: boolean;
export declare function PinPicker(props: PinPickerProps): ReactElement | null;
