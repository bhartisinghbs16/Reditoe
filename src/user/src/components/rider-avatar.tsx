import React from "react";
import { Photo } from "@/components/photo";
import { Thumb } from "@/components/ui";
import { accents } from "@/lib/theme";
import { mediaUrl } from "@/lib/api";

/**
 * The delivery partner's photo, or their initial when there is none to show.
 *
 * The server signs the link afresh on every poll. Following each new link
 * would reload the picture every two seconds, so the first one is kept until
 * the file itself changes.
 */
export function RiderAvatar({
  name,
  photo,
  size,
}: {
  name: string;
  photo?: string | null;
  size: number;
}) {
  const file = photo?.split("?")[0] ?? "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const uri = React.useMemo(() => mediaUrl(photo), [file]);
  const [failed, setFailed] = React.useState("");

  if (!uri || failed === file) {
    return <Thumb label={name} tint={accents.green} size={size} radius={size / 2} />;
  }
  return (
    <Photo
      uri={uri}
      width={size}
      height={size}
      radius={size / 2}
      tint={accents.green}
      onError={() => setFailed(file)}
    />
  );
}
