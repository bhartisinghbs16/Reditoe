import { Image, Platform } from "react-native";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

/**
 * Makes a photo small enough to send quickly.
 *
 * A phone camera's picture is 4-8 MB. Sending six of them over mobile data was
 * most of the wait after Submit, and anything over 5 MB was refused by the
 * server outright. Documents only need to be legible, so photos are scaled to
 * at most 1600 px on the long side and saved as JPEG; that is a few hundred KB
 * and still reads clearly. PDFs and anything that cannot be decoded are sent
 * as they are.
 */

const LONGEST_SIDE = 1600;

export interface PickedFile {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
}

function looksLikeImage(file: PickedFile) {
  if (file.mimeType) return file.mimeType.startsWith("image/");
  return /\.(jpe?g|png|webp|heic|heif)$/i.test(String(file.name ?? file.uri));
}

export async function shrinkImage<T extends PickedFile>(file: T): Promise<T> {
  if (Platform.OS === "web" || !file.uri || !looksLikeImage(file)) return file;
  try {
    const { width, height } = await Image.getSize(file.uri);
    const context = ImageManipulator.manipulate(file.uri);
    if (Math.max(width, height) > LONGEST_SIDE) {
      context.resize(width >= height ? { width: LONGEST_SIDE } : { height: LONGEST_SIDE });
    }
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ compress: 0.72, format: SaveFormat.JPEG });
    const base = String(file.name ?? "photo").replace(/\.[^.]+$/, "");
    // The picked size no longer applies to the shrunk copy.
    const shrunk: any = { ...file, uri: saved.uri, name: `${base}.jpg`, mimeType: "image/jpeg" };
    delete shrunk.size;
    return shrunk as T;
  } catch {
    // Better the original, slowly, than nothing.
    return file;
  }
}
