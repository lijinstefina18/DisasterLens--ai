import type { VercelRequest, VercelResponse } from '@vercel/node';
import { methodNotAllowed, sendJsonError } from '../server/apiUtils.ts';
import { handleHealth } from '../server/handlers.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (req.method !== 'GET') {
      return methodNotAllowed(res, ['GET']);
    }
    handleHealth(req, res);
  } catch (err) {
    sendJsonError(res, 500, err instanceof Error ? err.message : 'Health check failed');
  }
}
