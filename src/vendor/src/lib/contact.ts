import { Linking } from "react-native";
import { Alert } from "@/lib/alert";
import { callNumber } from "@/lib/call";

/** How to reach Reditoe without an account: the numbers the client gave. */
const SUPPORT_PHONE = "+91 73303 62674";
const SUPPORT_EMAIL = "info@reditoe.com";

/** Asks whether to ring or write. For screens where Help & Support needs a login. */
export function askForHelp() {
  Alert.alert("Need help?", `Call ${SUPPORT_PHONE} or write to ${SUPPORT_EMAIL}.`, [
    { text: "Close", style: "cancel" },
    {
      text: "Email us",
      onPress: () =>
        void Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() =>
          Alert.alert("No email app", `Write to ${SUPPORT_EMAIL} from any email account.`)
        ),
    },
    { text: "Call us", onPress: () => void callNumber(SUPPORT_PHONE) },
  ]);
}
