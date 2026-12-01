import fs from 'fs';
import os from 'os';
import path from 'path';

export const IS_SERVERLESS = Boolean(
  process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NOW_REGION
);

function resolveWritableDir(localSubdir: string, tmpSubdir: string): string {
  const preferred = path.resolve(process.cwd(), localSubdir);
  if (!IS_SERVERLESS) {
    try {
      fs.mkdirSync(preferred, { recursive: true });
      fs.accessSync(preferred, fs.constants.W_OK);
      return preferred;
    } catch {
      // Fall through to tmp dir if project root is read-only
    }
  }
  const tmpDir = path.join(os.tmpdir(), tmpSubdir);
  fs.mkdirSync(tmpDir, { recursive: true });
  return tmpDir;
}

export const DATA_DIR = resolveWritableDir('data', 'disasterlens_data');
export const UPLOAD_DIR = resolveWritableDir('uploads', 'disasterlens_uploads');
export const OUTPUTS_DIR = resolveWritableDir(path.join('public', 'outputs'), 'disasterlens_outputs');
export const PUBLIC_DIR = path.resolve(process.cwd(), 'public');

export const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff']);
export const ALLOWED_VIDEO_EXT = new Set(['.mp4', '.mov', '.webm']);
export const ALLOWED_SRT_EXT = new Set(['.srt']);

// Vercel serverless functions enforce ~4.5 MB request body ceiling
export const MAX_UPLOAD_FILE_BYTES = IS_SERVERLESS ? Math.floor(4.3 * 1024 * 1024) : 25 * 1024 * 1024;
export const MAX_SERVERLESS_TOTAL_BYTES = Math.floor(4.4 * 1024 * 1024);

export function assertSafePath(target: string, baseDir: string): string {
  const resolved = path.resolve(target);
  const normalizedBase = path.resolve(baseDir);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Invalid file path boundary');
  }
  return resolved;
}

export function verifyMagicBytesBuffer(buf: Buffer, kind: 'image' | 'video' | 'srt'): boolean {
  if (buf.length < 4) return false;

  if (kind === 'image') {
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isWebp =
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP';
    const isTiff =
      (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a);
    return isJpeg || isPng || isWebp || isTiff;
  }

  if (kind === 'video') {
    const isMp4OrMov = buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
    const isWebm = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    return isMp4OrMov || isWebm;
  }

  // SRT text sanity check (no null bytes in header)
  const checkLen = Math.min(buf.length, 64);
  return !buf.subarray(0, checkLen).includes(0x00);
}

export function verifyMagicBytes(filePath: string, kind: 'image' | 'video' | 'srt'): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
    return verifyMagicBytesBuffer(buf.subarray(0, bytesRead), kind);
  } finally {
    fs.closeSync(fd);
  }
}

export function fileToDataUrl(filePath: string, mimeOverride?: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    mimeOverride ??
    (ext === '.png'
      ? 'image/png'
      : ext === '.webp'
      ? 'image/webp'
      : ext === '.tif' || ext === '.tiff'
      ? 'image/tiff'
      : 'image/jpeg');
  const data = fs.readFileSync(filePath);
  return `data:${mime};base64,${data.toString('base64')}`;
}
