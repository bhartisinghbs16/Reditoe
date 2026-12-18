import React from "react";
import {
  KeyboardAvoidingView as ControllerAvoidingView,
  KeyboardAwareScrollView,
  type KeyboardAvoidingViewProps,
  type KeyboardAwareScrollViewProps,
  type KeyboardAwareScrollViewRef,
} from "react-native-keyboard-controller";
import { cssInterop } from "nativewind";

/**
 * Forms that keep the field being typed into above the keyboard.
 *
 * Android apps now draw edge to edge, and in that mode the system no longer
 * shrinks the window when the keyboard opens - so a plain ScrollView left the
 * lower fields of a form (emergency contact, bank details, the email code)
 * sitting underneath it. This scrolls the focused input into view instead,
 * on both platforms. Needs the KeyboardProvider in the root layout.
 *
 * The gap kept between the field and the keyboard is roomy enough (96) for
 * the button that usually sits under a field - Verify code, Send code - to
 * show as well: the client reported the field visible but its button hidden.
 *
 * Taps are passed through while the keyboard is open: with the default, the
 * first tap on Continue only closed the keyboard and the button looked dead.
 */

cssInterop(KeyboardAwareScrollView, {
  className: "style",
  contentContainerClassName: "contentContainerStyle",
});
cssInterop(ControllerAvoidingView, { className: "style" });

export type KeyboardScrollRef = KeyboardAwareScrollViewRef;

export const KeyboardScroll = React.forwardRef<
  KeyboardAwareScrollViewRef,
  KeyboardAwareScrollViewProps & { className?: string; contentContainerClassName?: string }
>(function KeyboardScroll(
  { bottomOffset = 96, keyboardShouldPersistTaps = "handled", ...rest },
  ref
) {
  return (
    <KeyboardAwareScrollView
      ref={ref}
      bottomOffset={bottomOffset}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      {...(rest as KeyboardAwareScrollViewProps)}
    />
  );
});

/**
 * For screens with a fixed composer at the bottom (chat, support): lifts the
 * whole screen by the keyboard's height. React Native's own version does
 * nothing on an edge-to-edge Android window.
 */
export function KeyboardAvoider({
  behavior = "padding",
  ...rest
}: KeyboardAvoidingViewProps & { className?: string }) {
  return <ControllerAvoidingView behavior={behavior} {...(rest as KeyboardAvoidingViewProps)} />;
}
