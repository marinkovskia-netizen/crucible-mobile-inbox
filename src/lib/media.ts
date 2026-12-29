import { DraftAttachment } from '../types';
import { formatBytes, generateDropId } from './encoding';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB hard per-file limit
export const MAX_IMAGE_EDGE_PX = 1280;

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function decodeImageSource(
  blob: Blob
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Scales photos/sketches to max 1280px longest edge via offscreen canvas,
 * exports image/webp quality 0.80 (falling back to image/jpeg if WebP encoding
 * isn't supported), and enforces a strict < 5 MB per-file guard.
 */
export async function processImageBlob(
  inputBlob: Blob,
  name?: string
): Promise<DraftAttachment> {
  const source = await decodeImageSource(inputBlob);
  try {
    const longest = Math.max(source.width, source.height);
    const scale = longest > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / longest : 1;
    const targetWidth = Math.max(1, Math.round(source.width * scale));
    const targetHeight = Math.max(1, Math.round(source.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    source.draw(ctx, targetWidth, targetHeight);

    const qualities = [0.8, 0.65, 0.5];
    let outputBlob: Blob | null = null;

    for (const q of qualities) {
      let candidate = await canvasToBlob(canvas, 'image/webp', q);
      if (!candidate || candidate.type !== 'image/webp') {
        candidate = await canvasToBlob(canvas, 'image/jpeg', Math.min(0.85, q + 0.04));
      }
      if (candidate && candidate.size < MAX_ATTACHMENT_BYTES) {
        outputBlob = candidate;
        break;
      }
      outputBlob = candidate;
    }

    if (!outputBlob) {
      throw new Error('Failed to compress image.');
    }

    if (outputBlob.size >= MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Image exceeds the 5 MB per-file limit (${formatBytes(outputBlob.size)}).`
      );
    }

    const mimeType = outputBlob.type || 'image/jpeg';
    const previewUrl = URL.createObjectURL(outputBlob);

    return {
      localId: generateDropId(),
      kind: 'image',
      mime_type: mimeType,
      bytes: outputBlob.size,
      width: targetWidth,
      height: targetHeight,
      blob: outputBlob,
      previewUrl,
      name: name || (mimeType === 'image/webp' ? 'capture.webp' : 'capture.jpg'),
    };
  } finally {
    source.cleanup();
  }
}

async function probeAudioDuration(blob: Blob): Promise<number | undefined> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<number | undefined>((resolve) => {
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      const timer = window.setTimeout(() => resolve(undefined), 1500);
      audio.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration * 10) / 10 : undefined;
        resolve(dur);
      };
      audio.onerror = () => {
        window.clearTimeout(timer);
        resolve(undefined);
      };
      audio.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function processAudioBlob(
  blob: Blob,
  knownDurationSec?: number,
  name?: string
): Promise<DraftAttachment> {
  if (blob.size >= MAX_ATTACHMENT_BYTES) {
    throw new Error(
      `Audio file exceeds the 5 MB per-file limit (${formatBytes(blob.size)}).`
    );
  }

  const durationSec =
    typeof knownDurationSec === 'number' && knownDurationSec > 0
      ? Math.round(knownDurationSec * 10) / 10
      : await probeAudioDuration(blob);

  const mimeType = blob.type || 'audio/webm;codecs=opus';
  const previewUrl = URL.createObjectURL(blob);

  return {
    localId: generateDropId(),
    kind: 'audio',
    mime_type: mimeType,
    bytes: blob.size,
    duration_sec: durationSec,
    blob,
    previewUrl,
    name: name || 'voice-memo.webm',
  };
}
