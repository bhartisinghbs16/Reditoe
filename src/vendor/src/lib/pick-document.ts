import * as DocumentPicker from "expo-document-picker";
import { uploadKycDocument } from "@/lib/api";
import { shrinkImage } from "@/lib/shrink-image";

/** What the upload endpoint calls each kind of document in the vendor's record. */
const UPLOAD_NAME: Record<string, string> = {
  fssai: "fssai",
  pan: "pan",
  gst: "gst",
  aadhaar: "aadhaar",
  shop: "shop",
  bank: "cancelledCheque",
};

/** The documents a vendor can send themselves; the rest go through support. */
export const canUpload = (type: string) => type in UPLOAD_NAME;

const TYPES = ["image/jpeg", "image/png", "application/pdf"];

/** Lets the vendor choose a file and sends it. False when they backed out. */
export async function pickAndUploadDocument(
  type: string,
  onSending?: () => void
): Promise<boolean> {
  const picked = await DocumentPicker.getDocumentAsync({ type: TYPES, copyToCacheDirectory: true });
  if (picked.canceled || !picked.assets?.[0]) return false;

  onSending?.();
  const file = await shrinkImage(picked.assets[0]);
  const size = file.size ?? file.file?.size;
  if (size && size > 5 * 1024 * 1024) {
    throw new Error("That file is over 5 MB. Choose a smaller one.");
  }

  const body = new FormData();
  const name = file.name ?? `${type}.jpg`;
  if (file.file) body.append("document", file.file, name);
  else {
    const pdf = /\.pdf$/i.test(name);
    body.append("document", {
      uri: file.uri,
      name,
      type: file.mimeType ?? (pdf ? "application/pdf" : "image/jpeg"),
    } as any);
  }
  body.append("documentType", UPLOAD_NAME[type] ?? type);
  await uploadKycDocument(body);
  return true;
}
