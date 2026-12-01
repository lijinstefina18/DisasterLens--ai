import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClientError, fetchJson } from '../src/utils/apiClient.ts';

test('fetchJson parses valid JSON 200 responses cleanly', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: true, count: 3 }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })) as typeof fetch;

  try {
    const data = await fetchJson<{ ok: boolean; count: number }>('/api/test');
    assert.deepEqual(data, { ok: true, count: 3 });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchJson prevents "Unexpected token < is not valid JSON" on HTML 404/error pages', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('<!doctype html><html><body>The page could not be found</body></html>', {
      status: 404,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })) as typeof fetch;

  try {
    await assert.rejects(
      () => fetchJson('/api/missing'),
      (err: unknown) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.status, 404);
        assert.ok(!err.message.includes('Unexpected token'));
        assert.ok(err.message.includes('could not be found'));
        return true;
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('fetchJson maps 413 payload errors and JSON { error } payloads cleanly', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('Request Entity Too Large', {
      status: 413,
      headers: { 'content-type': 'text/plain' },
    })) as typeof fetch;

  try {
    await assert.rejects(
      () => fetchJson('/api/assess', { method: 'POST' }),
      (err: unknown) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.status, 413);
        assert.ok(err.message.includes('4.5 MB'));
        return true;
      }
    );

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Invalid image file signature.' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () => fetchJson('/api/assess', { method: 'POST' }),
      (err: unknown) => {
        assert.ok(err instanceof ApiClientError);
        assert.equal(err.status, 400);
        assert.equal(err.message, 'Invalid image file signature.');
        return true;
      }
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});
