import type { IncomingMessage, ServerResponse } from 'http';
import Busboy from 'busboy';
import fs from 'fs';
import path from 'path';
import type { z } from 'zod';
import {
  ALLOWED_IMAGE_EXT,
  ALLOWED_SRT_EXT,
  ALLOWED_VIDEO_EXT,
  IS_SERVERLESS,
  MAX_SERVERLESS_TOTAL_BYTES,
  MAX_UPLOAD_FILE_BYTES,
  UPLOAD_DIR,
  assertSafePath,
  verifyMagicBytesBuffer,
} from './runtimePaths.ts';

export interface UploadedTempFile {
  fieldname: string;
  originalname: string;
  path: string;
  size: number;
  mimetype: string;
}

export interface ParsedMultipartPayload {
  fields: Record<string, string>;
  files: Record<string, UploadedTempFile>;
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export function sendJsonError(
  res: ServerResponse,
  status: number,
  message: string,
  details?: unknown
): void {
  sendJson(res, status, {
    error: message,
    ...(details !== undefined ? { details } : {}),
  });
}

export function methodNotAllowed(res: ServerResponse, allowed: string[]): void {
  res.setHeader('Allow', allowed.join(', '));
  sendJsonError(res, 405, `Method not allowed. Allowed: ${allowed.join(', ')}`);
}

export function getQueryParam(
  req: IncomingMessage & { query?: Record<string, unknown>; params?: Record<string, string> },
  key: string
): string {
  const fromParams = req.params?.[key];
  if (typeof fromParams === 'string') return fromParams;
  const q = req.query?.[key];
  if (Array.isArray(q)) return typeof q[0] === 'string' ? q[0] : '';
  if (typeof q === 'string') return q;
  if (req.url) {
    const u = new URL(req.url, 'http://localhost');
    return u.searchParams.get(key) ?? '';
  }
  return '';
}

export async function readJsonBody<T>(
  req: IncomingMessage & { body?: unknown },
  schema: z.ZodType<T>
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  try {
    let rawBody: unknown = req.body;
    if (rawBody === undefined) {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > MAX_SERVERLESS_TOTAL_BYTES) {
          return {
            ok: false,
            status: 413,
            error: 'JSON request body exceeds 4.4 MB limit.',
          };
        }
        chunks.push(buf);
      }
      const rawText = Buffer.concat(chunks).toString('utf-8').trim();
      if (!rawText) {
        rawBody = {};
      } else {
        try {
          rawBody = JSON.parse(rawText);
        } catch {
          return {
            ok: false,
            status: 400,
            error: 'Request body must be valid JSON.',
          };
        }
      }
    } else if (typeof rawBody === 'string') {
      try {
        rawBody = rawBody.trim() ? JSON.parse(rawBody) : {};
      } catch {
        return {
          ok: false,
          status: 400,
          error: 'Request body must be valid JSON.',
        };
      }
    }

    const parsed = schema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const pathStr = firstIssue?.path?.join('.') || 'body';
      return {
        ok: false,
        status: 400,
        error: `Validation error (${pathStr}): ${firstIssue?.message ?? 'Invalid request payload'}`,
      };
    }

    return { ok: true, data: parsed.data };
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : 'Unable to parse request JSON',
    };
  }
}

export function cleanupTempFiles(files: Record<string, UploadedTempFile> | undefined): void {
  if (!files) return;
  for (const f of Object.values(files)) {
    try {
      if (f?.path && fs.existsSync(f.path)) {
        fs.unlinkSync(f.path);
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function parseMultipartUpload(req: IncomingMessage): Promise<ParsedMultipartPayload> {
  const contentType = String(req.headers['content-type'] ?? '');
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    throw new Error('Request must use multipart/form-data to upload imagery or telemetry.');
  }

  return await new Promise<ParsedMultipartPayload>((resolve, reject) => {
    const fields: Record<string, string> = {};
    const files: Record<string, UploadedTempFile> = {};
    let settled = false;
    let totalBytes = 0;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupTempFiles(files);
      reject(err);
    };

    const busboy = Busboy({
      headers: req.headers,
      limits: {
        files: 4,
        fileSize: MAX_UPLOAD_FILE_BYTES,
        fields: 30,
        fieldSize: 64 * 1024,
      },
    });

    const pendingWrites: Promise<void>[] = [];

    busboy.on('field', (name, value) => {
      fields[name] = value;
    });

    busboy.on('file', (fieldname, stream, info) => {
      const originalname = info.filename || 'upload.bin';
      const ext = path.extname(originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');

      const kind: 'image' | 'video' | 'srt' | null =
        fieldname === 'video'
          ? 'video'
          : fieldname === 'srt'
          ? 'srt'
          : fieldname === 'image' || fieldname === 'before_image'
          ? 'image'
          : null;

      if (!kind) {
        stream.resume();
        return;
      }

      if (kind === 'video' && !ALLOWED_VIDEO_EXT.has(ext)) {
        stream.resume();
        return fail(new Error('Unsupported video format. Supported: MP4, MOV, WEBM.'));
      }
      if (kind === 'srt' && !ALLOWED_SRT_EXT.has(ext)) {
        stream.resume();
        return fail(new Error('Unsupported telemetry format. Supported: DJI .SRT.'));
      }
      if (kind === 'image' && !ALLOWED_IMAGE_EXT.has(ext)) {
        stream.resume();
        return fail(new Error('Unsupported image format. Supported: JPG, JPEG, PNG, WEBP, TIF/TIFF.'));
      }

      const chunks: Buffer[] = [];
      let fileSize = 0;
      let truncated = false;

      stream.on('data', (chunk: Buffer) => {
        fileSize += chunk.length;
        totalBytes += chunk.length;
        if (IS_SERVERLESS && totalBytes > MAX_SERVERLESS_TOTAL_BYTES) {
          truncated = true;
          stream.resume();
          fail(
            new Error(
              'Combined upload exceeds the 4 MB serverless payload limit. Images are automatically compressed—try lower resolution or single-image mode.'
            )
          );
          return;
        }
        chunks.push(chunk);
      });

      stream.on('limit', () => {
        truncated = true;
        stream.resume();
        fail(
          new Error(
            IS_SERVERLESS
              ? 'Uploaded file exceeds the 4 MB serverless limit.'
              : 'Uploaded file exceeds the 25 MB limit.'
          )
        );
      });

      const writePromise = new Promise<void>((resFile) => {
        stream.on('end', () => {
          if (settled || truncated) {
            resFile();
            return;
          }
          if (fileSize === 0) {
            resFile();
            return;
          }
          const fullBuf = Buffer.concat(chunks);
          if (!verifyMagicBytesBuffer(fullBuf, kind)) {
            fail(new Error(`Invalid ${kind} file signature (${originalname}).`));
            resFile();
            return;
          }

          const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
          const destPath = assertSafePath(path.join(UPLOAD_DIR, filename), UPLOAD_DIR);
          fs.writeFileSync(destPath, fullBuf);
          files[fieldname] = {
            fieldname,
            originalname,
            path: destPath,
            size: fileSize,
            mimetype: info.mimeType || 'application/octet-stream',
          };
          resFile();
        });
      });

      pendingWrites.push(writePromise);
    });

    busboy.on('error', (err) => {
      fail(err instanceof Error ? err : new Error('Multipart upload parsing failed'));
    });

    busboy.on('finish', async () => {
      try {
        await Promise.all(pendingWrites);
        if (!settled) {
          settled = true;
          resolve({ fields, files });
        }
      } catch (err) {
        fail(err instanceof Error ? err : new Error('File write error'));
      }
    });

    req.pipe(busboy);
  });
}
