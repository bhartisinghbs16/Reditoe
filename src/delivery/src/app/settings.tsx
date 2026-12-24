import React from "react";
import { Linking, Platform, View } from "react-native";
import { Divider, LinkRow, NoteBar, Panel, Screen, Txt } from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { useStore } from "@/lib/store";

/**
 * Settings.
 *
 * Four switches stood here that saved a choice nothing ever read: alerts came
 * and the location was sent whichever way they were set. The phone's own
 * settings do control both, so that is what these rows open.
 */

/** The published policies, which is what these rows should open. */
const PRIVACY_URL = "https://www.reditoe.com/privacy.html";
const TERMS_URL = "https://www.reditoe.com/terms.html";

export default function Settings() {
  const { rider } = useStore();
  const openPhoneSettings = () => void Linking.openSettings().catch(() => {});

  return (
    <Screen>
      <ScreenHeader title="Settings" trailing="none" />

      <View className="gap-3.5 px-4 pt-3.5">
        {/* A browser has no settings page to open. */}
        {Platform.OS !== "web" && (
          <Panel title="Phone permissions" bodyClassName="pb-2">
            <LinkRow
              icon="notifications-outline"
              tint="amber"
              title="Notifications"
              detail="Sound and alerts for new orders and payouts"
              onPress={openPhoneSettings}
            />
            <Divider className="ml-16" />
            <LinkRow
              icon="location-outline"
              tint="blue"
              title="Location"
              detail="Needed to offer you orders nearby"
              onPress={openPhoneSettings}
            />
          </Panel>
        )}

        <Panel title="Privacy" bodyClassName="pb-2">
          <LinkRow
            icon="document-text-outline"
            tint="slate"
            onPress={() => Linking.openURL(PRIVACY_URL)}
            title="Privacy Policy"
            detail="How Reditoe handles your data"
          />
          <Divider className="ml-16" />
          <LinkRow
            icon="shield-outline"
            tint="slate"
            onPress={() => Linking.openURL(TERMS_URL)}
            title="Terms & Conditions"
            detail="Partner agreement"
          />
        </Panel>

        <NoteBar
          tone="green"
          icon="shield-checkmark"
          title="Your location is only shared while you are online."
          detail="It stops the moment you go offline, and is never shared with customers after a delivery."
        />

        <Txt size="tiny" tone="faint" className="text-center">
          App Version {rider.appVersion}
        </Txt>
      </View>
    </Screen>
  );
}
