const ALLOWED_ROUTES = new Map([
  ['/v1/pairing/start', new Set(['POST'])],
  ['/v1/pairing/poll', new Set(['POST'])],
  ['/v1/auth/refresh', new Set(['POST'])],
  ['/v1/device/me', new Set(['GET'])],
  ['/v1/entries', new Set(['POST'])],
]);

const MAX_BODY_BYTES = 64 * 1024;
const FORWARDED_HEADERS = ['authorization', 'content-type', 'x-project-key', 'idempotency-key', 'accept'];

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      ...extraHeaders,
    },
  });
}

export function validateDocHubBaseUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let parsed;
  try { parsed = new URL(raw.trim()); } catch { return null; }
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }
  return parsed.href.replace(/\/+$/, '');
}

/**
 * Controlled reverse proxy from `/dochub/v1/*` to the configured DocHub API.
 * Strictly allowlists pairing, token refresh, device status, and entry append routes.
 */
export async function handleDocHubProxyRequest(request, env, { fetchImpl = globalThis.fetch } = {}) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/dochub/')) {
    return json({ code: 'NOT_FOUND', message: 'Route not found.' }, 404);
  }

  const upstreamPath = url.pathname.slice('/dochub'.length);
  const allowedMethods = ALLOWED_ROUTES.get(upstreamPath);
  if (!allowedMethods) {
    return json({ code: 'NOT_FOUND', message: 'DocHub proxy route is not allowed.' }, 404);
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': [...allowedMethods, 'OPTIONS'].join(', '),
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Project-Key, Idempotency-Key',
        'Access-Control-Max-Age': '86400',
        'Cache-Control': 'no-store',
      },
    });
  }

  if (!allowedMethods.has(request.method)) {
    return json(
      { code: 'METHOD_NOT_ALLOWED', message: `Use ${[...allowedMethods].join(' or ')}.` },
      405,
      { Allow: [...allowedMethods, 'OPTIONS'].join(', ') },
    );
  }

  const baseUrl = validateDocHubBaseUrl(env?.DOCHUB_API_URL);
  if (!baseUrl) {
    return json(
      { code: 'DOCHUB_NOT_CONFIGURED', message: 'DocHub upstream API URL is not configured on this Worker.' },
      503,
    );
  }

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (!headers.has('x-project-key') && typeof env?.DOCHUB_PROJECT_KEY === 'string' && env.DOCHUB_PROJECT_KEY.trim()) {
    headers.set('x-project-key', env.DOCHUB_PROJECT_KEY.trim());
  }

  let body;
  if (request.method === 'POST') {
    let rawBytes;
    try {
      rawBytes = new Uint8Array(await request.arrayBuffer());
    } catch {
      return json({ code: 'INVALID_BODY', message: 'Unable to read request body.' }, 400);
    }
    if (rawBytes.byteLength > MAX_BODY_BYTES) {
      return json({ code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds 64 KB limit.' }, 413);
    }
    body = rawBytes;
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  }

  let upstreamRes;
  try {
    upstreamRes = await fetchImpl(`${baseUrl}${upstreamPath}`, {
      method: request.method,
      headers,
      body,
      redirect: 'manual',
    });
  } catch {
    return json(
      { code: 'DOCHUB_UPSTREAM_FAILED', message: 'Unable to reach DocHub service.' },
      502,
    );
  }

  if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
    return json(
      { code: 'DOCHUB_UPSTREAM_REDIRECT', message: 'Unexpected redirect from DocHub service.' },
      502,
    );
  }

  const contentType = upstreamRes.headers.get('content-type') || 'application/json; charset=utf-8';
  let responseText;
  try {
    responseText = await upstreamRes.text();
  } catch {
    return json(
      { code: 'DOCHUB_UPSTREAM_FAILED', message: 'Failed to read DocHub response.' },
      502,
    );
  }

  return new Response(responseText, {
    status: upstreamRes.status,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
