/** A photo ready to send: small, upright, and without the location and camera details phones hide inside pictures. */
export interface Photo {
  type: 'image/jpeg';
  /** Base64, without a data: prefix. */
  data: string;
}

/** Sharp enough to read a full textbook page, small enough for a slow connection. */
const LONG_EDGE = 1568;
/** Base64 characters. The server takes a little more than this. */
const MAX_CHARS = 2_000_000;
/** Anything bigger is not a phone photo, and could freeze the page while it opens. */
const MAX_FILE = 40 * 1024 * 1024;
const QUALITIES = [0.85, 0.7, 0.5];

/** Its message is written for the student. */
export class PhotoError extends Error {}

export const photoUrl = (photo: Photo): string => `data:${photo.type};base64,${photo.data}`;

/** The size a photo is drawn at: never bigger than it was, and never so thin that it disappears. */
export function fit(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, LONG_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Opens a picture the student chose and redraws it as a small JPEG. */
export async function preparePhoto(file: Blob): Promise<Photo> {
  if (file.type && !file.type.startsWith('image/')) throw new PhotoError('That file is not a photo. Choose a picture.');
  if (file.size > MAX_FILE) throw new PhotoError('That picture is too large. Take a photo of just the question.');
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new PhotoError("This browser can't open that picture. Take a new photo, or save it as a JPEG first.");
  }
  try {
    const canvas = document.createElement('canvas');
    Object.assign(canvas, fit(picture.width, picture.height));
    const pen = canvas.getContext('2d');
    if (!pen) throw new PhotoError("This browser couldn't prepare the photo. Try another browser.");
    // See-through pictures would otherwise turn black.
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITIES) {
      const [head, data] = canvas.toDataURL('image/jpeg', quality).split(',');
      if (head === 'data:image/jpeg;base64' && data && data.length <= MAX_CHARS) return { type: 'image/jpeg', data };
    }
    throw new PhotoError("This browser couldn't prepare the photo. Try a photo of just the question.");
  } finally {
    picture.close();
  }
}

/** The first picture in something pasted, or null. */
export const pictureIn = (data: DataTransfer): File | null => Array.from(data.files).find((f) => f.type.startsWith('image/')) ?? null;
