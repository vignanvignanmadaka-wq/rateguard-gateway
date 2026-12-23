import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TokenBucketLimiter } from './rateLimiter.js';
import { UrlStore } from './urlStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_INDEX = path.resolve(__dirname, '..', 'public', 'index.html');

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Request payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON request body'));
      }
    });
    req.on('error', reject);
  });
}

function getClientKey(req) {
  const apiKey = req.headers['x-api-key'];
  if (typeof apiKey === 'string' && apiKey.trim()) {
    return `key:${apiKey.trim()}`;
  }
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return `ip:${forwarded.split(',')[0].trim()}`;
  }
  return `ip:${req.socket?.remoteAddress || '127.0.0.1'}`;
}

export function createRateGuardServer({
  capacity = 20,
  refillPerSec = 2,
  dataFile = null,
  now = () => Date.now(),
} = {}) {
  const limiter = new TokenBucketLimiter({ capacity, refillPerSec, now });
  const store = new UrlStore({ dataFile });

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = req.method || 'GET';

    if (pathname === '/' && method === 'GET') {
      if (fs.existsSync(PUBLIC_INDEX)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(PUBLIC_INDEX, 'utf8'));
        return;
      }
      return sendJson(res, 200, { service: 'RateGuard API Gateway & URL Shortener' });
    }

    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, {
        status: 'ok',
        linksCount: store.list().length,
        limiter: { capacity, refillPerSec },
      });
    }

    const clientKey = getClientKey(req);

    if (pathname === '/api/ratelimit/status' && method === 'GET') {
      return sendJson(res, 200, limiter.inspect(clientKey));
    }

    // Enforce token-bucket rate limits on API and redirect endpoints.
    const rateResult = limiter.consume(clientKey);
    const rateHeaders = {
      'X-RateLimit-Limit': String(rateResult.limit),
      'X-RateLimit-Remaining': String(rateResult.remaining),
      'X-RateLimit-Reset': String(rateResult.resetSec),
    };

    if (!rateResult.allowed) {
      return sendJson(
        res,
        429,
        {
          error: 'Rate limit exceeded. Slow down and retry after cooldown.',
          retryAfterSec: rateResult.retryAfterSec,
        },
        {
          ...rateHeaders,
          'Retry-After': String(rateResult.retryAfterSec),
        },
      );
    }

    if (pathname === '/api/links' && method === 'GET') {
      return sendJson(res, 200, { links: store.list() }, rateHeaders);
    }

    if (pathname === '/api/links' && method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { error: err.message }, rateHeaders);
      }
      const created = store.create({
        targetUrl: body.targetUrl,
        customCode: body.customCode,
        ttlSeconds: body.ttlSeconds,
      });
      if (created.error) {
        return sendJson(res, created.status || 400, { error: created.error }, rateHeaders);
      }
      return sendJson(res, 201, { link: created.link }, rateHeaders);
    }

    const statsMatch = pathname.match(/^\/api\/links\/([a-zA-Z0-9_-]+)\/stats$/);
    if (statsMatch && method === 'GET') {
      const link = store.get(statsMatch[1]);
      if (!link) {
        return sendJson(res, 404, { error: 'Short link not found' }, rateHeaders);
      }
      return sendJson(res, 200, { link }, rateHeaders);
    }

    const deleteMatch = pathname.match(/^\/api\/links\/([a-zA-Z0-9_-]+)$/);
    if (deleteMatch && method === 'DELETE') {
      const ok = store.delete(deleteMatch[1]);
      if (!ok) {
        return sendJson(res, 404, { error: 'Short link not found' }, rateHeaders);
      }
      return sendJson(res, 200, { deleted: true }, rateHeaders);
    }

    const redirectMatch = pathname.match(/^\/([a-zA-Z0-9_-]+)$/);
    if (redirectMatch && method === 'GET') {
      const hit = store.recordHit(redirectMatch[1], req.headers.referer || 'direct');
      if (!hit) {
        return sendJson(res, 404, { error: 'Short link not found' }, rateHeaders);
      }
      if (hit.expired) {
        return sendJson(res, 410, { error: 'Short link has expired' }, rateHeaders);
      }
      res.writeHead(302, {
        ...rateHeaders,
        Location: hit.link.targetUrl,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    return sendJson(res, 404, { error: 'Route not found' }, rateHeaders);
  });

  return { server, limiter, store };
}
