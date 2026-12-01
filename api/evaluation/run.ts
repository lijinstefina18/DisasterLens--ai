import type { VercelRequest, VercelResponse } from '@vercel/node';
import { methodNotAllowed, sendJsonError } from '../../server/apiUtils.ts';
import { handleRunEvaluation } from '../../server/handlers.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (req.method !== 'POST') {
      return methodNotAllowed(res, ['POST']);
    }
    await handleRunEvaluation(req, res);
  } catch (err) {
    sendJsonError(res, 500, err instanceof Error ? err.message : 'Failed to run evaluation');
  }
}
