import { Jimp } from 'jimp';
import { readOriginal, readPreview, sha256, storePreview } from './store.js';

/**
 * Steps for the preview of a photo, as used in the damage report: longest side and JPEG quality,
 * smaller until it stays below the cap. Half an A4 page wide that is still sharp in print, and
 * 16 photos stay below 2 MB, so a report fits into one mail over Microsoft Graph (ADR 0022).
 */
const PREVIEW_STEPS = [
  { pixels: 1000, quality: 60 },
  { pixels: 800, quality: 50 },
  { pixels: 600, quality: 45 },
] as const;
export const PREVIEW_MAX_BYTES = 110 * 1024;

/** The preview of an original as JPEG, or undefined if it is no readable picture. */
export async function makePreview(original: Buffer): Promise<Buffer | undefined> {
  let image;
  try {
    image = await Jimp.read(original);
  } catch {
    return undefined;
  }
  let result: Buffer | undefined;
  for (const step of PREVIEW_STEPS) {
    const scaled = image.clone();
    // Only ever smaller: a small photo stays as it is.
    if (Math.max(image.width, image.height) > step.pixels) {
      scaled.scaleToFit({ w: step.pixels, h: step.pixels });
    }
    result = await scaled.getBuffer('image/jpeg', { quality: step.quality });
    if (result.length <= PREVIEW_MAX_BYTES) break;
  }
  return result;
}

/**
 * Makes and keeps the preview next to the original once it has come in, so a damage report does
 * not decode every original again (about 1.5 s for 12 megapixels). Never touches the original.
 */
export async function keepPreview(dir: string, id: string, original: Buffer): Promise<void> {
  const preview = await makePreview(original);
  if (preview) await storePreview(dir, id, preview);
}

/**
 * Previews for the damage report. Missing ones are made from the original, but only if its
 * checksum still matches: an original that changed is left out and shows as not readable.
 * The API keeps what it made (`keep`); the worker only reads the media volume.
 */
export function previewsFrom(dir: string | undefined, options: { keep?: boolean } = {}) {
  return async (photo: { id: string; sha256: string }): Promise<Buffer | undefined> => {
    if (!dir) return undefined;
    const kept = await readPreview(dir, photo.id);
    if (kept) return kept;
    const original = await readOriginal(dir, photo.id);
    if (!original || sha256(original) !== photo.sha256) return undefined;
    const preview = await makePreview(original);
    if (preview && options.keep) await storePreview(dir, photo.id, preview).catch(() => {});
    return preview;
  };
}
