export class ApiClientError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
  }
}

function friendlyStatusMessage(status: number): string {
  if (status === 400) return 'The request contained invalid or missing fields. Check your inputs and try again.';
  if (status === 404) return 'The requested assessment endpoint or mission record could not be found.';
  if (status === 413) return 'The uploaded payload exceeds the 4.5 MB serverless upload limit. Please use smaller or compressed files.';
  if (status === 429) return 'Too many requests right now. Please wait a moment and try again.';
  if (status === 502 || status === 503 || status === 504) {
    return 'The analysis service timed out or is temporarily unavailable. Please try again.';
  }
  return `The server returned an unexpected response (HTTP ${status}). Please try again.`;
}

/**
 * Safely calls fetch and verifies response.ok + application/json content-type
 * BEFORE parsing JSON, converting non-JSON HTML/404 pages into clear user-friendly errors.
 */
export async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch {
    throw new ApiClientError(
      'Unable to reach the analysis service. Check your connection or use Demo Mission.',
      0
    );
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');

  if (!isJson) {
    // Drain body safely without ever exposing raw HTML/token parse exceptions to the UI
    await response.text().catch(() => '');
    throw new ApiClientError(friendlyStatusMessage(response.status), response.status);
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new ApiClientError(friendlyStatusMessage(response.status), response.status);
  }

  if (!response.ok) {
    const errObj = parsed as { error?: unknown; message?: unknown } | null;
    const msg =
      (typeof errObj?.error === 'string' && errObj.error.trim()) ||
      (typeof errObj?.message === 'string' && errObj.message.trim()) ||
      friendlyStatusMessage(response.status);
    throw new ApiClientError(msg, response.status);
  }

  return parsed as T;
}
