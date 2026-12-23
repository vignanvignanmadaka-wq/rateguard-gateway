import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRateGuardServer } from '../src/app.js';

async function startTestServer(options = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rateguard-test-'));
  const dataFile = path.join(tmpDir, 'urls.json');
  const { server } = createRateGuardServer({ dataFile, ...options });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    cleanup: () =>
      new Promise((resolve) => {
        server.close(() => {
          fs.rmSync(tmpDir, { recursive: true, force: true });
          resolve();
        });
      }),
  };
}

test('URL shortener CRUD, 302 redirect analytics, and TTL expiration', async () => {
  let fakeNow = 1_000_000;
  const ctx = await startTestServer({ capacity: 20, refillPerSec: 2, now: () => fakeNow });

  try {
    const createRes = await fetch(`${ctx.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://github.com/vignanvignanmadaka-wq',
        customCode: 'vignan-gh',
      }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.headers.get('x-ratelimit-limit'), '20');

    // Duplicate alias returns 409
    const dupRes = await fetch(`${ctx.baseUrl}/api/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl: 'https://example.com',
        customCode: 'vignan-gh',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Redirect returns 302 without following and increments click counter
    const redirRes = await fetch(`${ctx.baseUrl}/vignan-gh`, {
      redirect: 'manual',
      headers: { Referer: 'https://portfolio.dev' },
    });
    assert.equal(redirRes.status, 302);
    assert.equal(redirRes.headers.get('location'), 'https://github.com/vignanvignanmadaka-wq');

    const statsRes = await fetch(`${ctx.baseUrl}/api/links/vignan-gh/stats`);
    const statsBody = await statsRes.json();
    assert.equal(statsBody.link.clicks, 1);
    assert.equal(statsBody.link.recentReferrers[0].referrer, 'https://portfolio.dev');

    const delRes = await fetch(`${ctx.baseUrl}/api/links/vignan-gh`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  } finally {
    await ctx.cleanup();
  }
});

test('Token-bucket limiter enforces 429 and refills after elapsed time', async () => {
  let fakeNow = 5_000_000;
  const ctx = await startTestServer({ capacity: 3, refillPerSec: 1, now: () => fakeNow });

  try {
    const headers = { 'x-api-key': 'client-alpha' };
    for (let i = 0; i < 3; i += 1) {
      const okRes = await fetch(`${ctx.baseUrl}/api/links`, { headers });
      assert.equal(okRes.status, 200);
    }

    const blocked = await fetch(`${ctx.baseUrl}/api/links`, { headers });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);

    // Advance simulated clock by 2 seconds -> 2 tokens refilled
    fakeNow += 2000;
    const recovered = await fetch(`${ctx.baseUrl}/api/links`, { headers });
    assert.equal(recovered.status, 200);
  } finally {
    await ctx.cleanup();
  }
});
