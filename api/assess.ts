import type { VercelRequest, VercelResponse } from '@vercel/node';
import { methodNotAllowed, sendJsonError } from '../server/apiUtils.ts';
import { handleAssess } from '../server/handlers.ts';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (req.method !== 'POST') {
      return methodNotAllowed(res, ['POST']);
    }
    await handleAssess(req, res);
  } catch (err) {
    sendJsonError(res, 500, err instanceof Error ? err.message : 'Assessment handler error');
  }
}
