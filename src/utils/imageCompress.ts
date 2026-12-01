const DEFAULT_MAX_BYTES = 1.75 * 1024 * 1024; // ~1.75 MB target per image so pairs stay < 4 MB
export const VERCEL_MAX_IMAGE_BYTES = 3.9 * 1024 * 1024;

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Unable to decode image "${file.name}".`));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Browser image compression failed.'));
          return;
        }
        resolve(blob);
      },
      mime,
      quality
    );
  });
}

/**
 * Compresses an uploaded image in the browser so its size is strictly under 4 MB
 * (targeting <= ~1.75 MB so single or paired uploads stay within Vercel's 4.5 MB body limit).
 */
export async function compressImageForUpload(
  file: File,
  maxBytes: number = DEFAULT_MAX_BYTES
): Promise<File> {
  const lower = file.name.toLowerCase();
  // TIFF SAR files may not natively decode in browser <img>; validate <= 3.9 MB directly
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) {
    if (file.size > VERCEL_MAX_IMAGE_BYTES) {
      throw new Error(
        `TIFF file "${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB, which exceeds the 4 MB serverless limit. Export it as PNG/JPG first.`
      );
    }
    return file;
  }

  // Already small enough and browser-friendly
  if (file.size <= maxBytes && (file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp')) {
    return file;
  }

  const img = await loadImageFromFile(file);
  let width = img.naturalWidth || img.width || 1280;
  let height = img.naturalHeight || img.height || 720;

  // Cap longest edge at 1600px first for crisp aerial resolution under 4 MB
  const maxDim = 1600;
  if (width > maxDim || height > maxDim) {
    const scale = maxDim / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;

  let quality = 0.86;
  let bestBlob: Blob | null = null;

  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    bestBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
    if (bestBlob.size <= maxBytes) break;

    if (quality > 0.56) {
      quality -= 0.14;
    } else {
      width = Math.max(480, Math.round(width * 0.78));
      height = Math.max(360, Math.round(height * 0.78));
    }
  }

  if (!bestBlob || bestBlob.size > VERCEL_MAX_IMAGE_BYTES) {
    throw new Error(
      `Could not compress "${file.name}" below the 4 MB upload limit. Please choose a smaller image.`
    );
  }

  const baseName = file.name.replace(/\.[^/.]+$/, '');
  return new File([bestBlob], `${baseName}.jpg`, {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });
}
