import React from "react";
import { Image, Linking, Pressable, View } from "react-native";
import { Alert } from "@/lib/alert";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Badge,
  Button,
  DetailRow,
  Divider,
  EmptyState,
  IconPlate,
  NoteBar,
  Panel,
  Screen,
  Txt,
} from "@/components/ui";
import { ScreenHeader } from "@/components/screen-header";
import { PartnerCard } from "@/components/partner-card";
import { docTone, type TintName } from "@/lib/theme";
import { useStore } from "@/lib/store";
import { api } from "@/lib/api";
import type { RiderDocument } from "@/lib/adapt";

/**
 * A single document: what is recorded about it, the file itself, and the
 * replace / delete row.
 *
 * The file used to be a drawing with a front and a back, whatever had been
 * uploaded. It is the partner's own upload now, and tapping it opens it.
 */

function DocumentPlate({ doc }: { doc: RiderDocument }) {
  const [broken, setBroken] = React.useState(false);
  const isImage = Boolean(doc.url) && !/\.pdf($|\?)/i.test(doc.url) && !broken;

  return (
    <Pressable
      onPress={() => void Linking.openURL(doc.url).catch(() => {})}
      disabled={!doc.url}
      accessibilityRole="button"
      accessibilityLabel={`Open ${doc.title}`}
      className="h-[220px] items-center justify-center overflow-hidden rounded-tile border border-line bg-surface-sunken active:opacity-80"
    >
      {isImage ? (
        <Image
          source={{ uri: doc.url }}
          style={{ width: "100%", height: "100%" }}
          resizeMode="contain"
          onError={() => setBroken(true)}
        />
      ) : (
        <>
          <IconPlate
            icon={doc.icon as keyof typeof Ionicons.glyphMap}
            tint={doc.tint as TintName}
            size={56}
            shape="circle"
          />
          <Txt weight="bold" className="mt-3">
            {doc.title}
          </Txt>
          <Txt size="tiny" tone="muted" className="mt-1">
            {doc.url ? "Tap to open the file" : "Uploaded"}
          </Txt>
        </>
      )}
    </Pressable>
  );
}

export default function DocumentDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { rider, documents, refresh } = useStore();
  const doc = documents.find((d) => d.id === id);
  const [removing, setRemoving] = React.useState(false);

  const remove = () => {
    Alert.alert(
      "Delete this document?",
      "You will need to upload it again before you can be verified.",
      [
        { text: "Keep it", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setRemoving(true);
            try {
              await api.deleteDocument(String(id));
              await refresh();
              router.replace("/documents");
            } catch (error) {
              Alert.alert(
                "Couldn't delete",
                error instanceof Error ? error.message : "Please try again."
              );
            } finally {
              setRemoving(false);
            }
          },
        },
      ]
    );
  };

  if (!doc) {
    return (
      <Screen>
        <ScreenHeader title="Document" trailing="none" />
        <EmptyState
          icon="document-outline"
          title="Document not found"
          detail="It may have been replaced. Open Documents to see what is on file."
        />
      </Screen>
    );
  }

  const rows = [
    { icon: "person-outline" as const, label: "Document Type", value: doc.title },
    { icon: "id-card-outline" as const, label: "Purpose", value: doc.purpose },
    {
      icon: "checkmark-circle-outline" as const,
      label: "Status",
      node: <Badge label={doc.status} tone={docTone[doc.status] ?? "neutral"} />,
    },
    { icon: "cloud-upload-outline" as const, label: "Uploaded On", value: doc.uploadedOn },
    { icon: "shield-checkmark-outline" as const, label: "Verification Date", value: doc.verifiedOn },
    { icon: "calendar-outline" as const, label: "Expiry Date", value: doc.expiry },
    { icon: "keypad-outline" as const, label: "Document Number", value: doc.number },
    { icon: "call-outline" as const, label: "Linked Mobile", value: rider.personal.phone },
  ];

  return (
    <Screen>
      <ScreenHeader title={doc.title} />

      <View className="gap-3.5 px-4 pt-3.5">
        <PartnerCard />

        {doc.status === "Rejected" && (
          <NoteBar
            tone="red"
            icon="alert-circle"
            title="This document was not accepted."
            detail={doc.note || "Please upload a clear copy of it again."}
          />
        )}

        <Panel bodyClassName="pb-2">
          {rows.map((row, index) => (
            <View key={row.label}>
              {index > 0 && <Divider className="ml-14" />}
              <DetailRow
                icon={row.icon}
                tint="green"
                label={row.label}
                value={row.value}
                valueNode={row.node}
              />
            </View>
          ))}
        </Panel>

        <Panel
          title="Document Image"
          bodyClassName="px-4 pb-4"
        >
          <DocumentPlate doc={doc} />

          {/*
            All three had no handler. "Download" is gone: the API does not hand
            the app a file to save. The other two now do what they say —
            replacing is an upload, and deleting asks first, because a partner
            who removes their licence stops being able to work.
          */}
          <View className="mt-3.5 flex-row gap-2">
            <Button
              label="Replace"
              variant="outline"
              accent="info"
              size="sm"
              icon="sync-outline"
              className="flex-1"
              onPress={() => router.push(`/documents?replace=${doc.id}` as never)}
            />
            <Button
              label={removing ? "Deleting…" : "Delete"}
              variant="outline"
              accent="brand"
              size="sm"
              icon="trash-outline"
              className="flex-1"
              disabled={removing}
              onPress={remove}
            />
          </View>
        </Panel>

        <NoteBar
          tone="green"
          icon="shield-checkmark"
          title={
            doc.status === "Verified" ? "Your document is verified and secure." : "Your document is kept secure."
          }
          detail="Only you and the Reditoe team can see it."
        />
      </View>
    </Screen>
  );
}
