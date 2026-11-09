import type { PreparedImage } from './claude';

// Photos from the phone camera are large; Claude reads text fine at this size,
// and a smaller upload means a faster answer.
const MAX_SIDE = 1568;
const PASSTHROUGH = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the photo.'));
    img.src = src;
  });
}

/** Downscale and re-encode a photo from the Even app as JPEG for Claude. */
export async function prepareImage(asset: { base64: string; mimeType: string }): Promise<PreparedImage> {
  const raw = asset.base64.replace(/^data:[^;]+;base64,/, '');
  const mimeType = asset.mimeType || 'image/jpeg';
  try {
    const img = await loadImage(`data:${mimeType};base64,${raw}`);
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), mediaType: 'image/jpeg' };
  } catch (err) {
    const passthrough = PASSTHROUGH.find((type) => type === mimeType);
    if (passthrough) return { base64: raw, mediaType: passthrough };
    throw err instanceof Error ? err : new Error('Could not read that photo.');
  }
}
