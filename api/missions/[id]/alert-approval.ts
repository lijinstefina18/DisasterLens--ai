import type { VercelRequest, VercelResponse } from '@vercel/node';
import { methodNotAllowed, sendJsonError } from '../../../server/apiUtils.ts';
import { handlePatchAlertApproval } from '../../../server/handlers.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    if (req.method !== 'PATCH') {
      return methodNotAllowed(res, ['PATCH']);
    }
    await handlePatchAlertApproval(req, res);
  } catch (err) {
    sendJsonError(res, 500, err instanceof Error ? err.message : 'Failed to update alert approval');
  }
}
