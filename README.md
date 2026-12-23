# RateGuard — API Rate Limiter & URL Shortener Gateway

A zero-dependency **Node.js (v20+)** API gateway and URL shortener featuring a **token-bucket rate limiter**, standard `X-RateLimit-*` / `Retry-After` headers, custom aliases, TTL expiration, click analytics, JSON persistence, and a live test dashboard.

## Features

- **Token-Bucket Rate Limiter (`src/rateLimiter.js`)**: Per-IP or `X-Api-Key` token bucket with configurable burst capacity and refill rate, exposing `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on `429` responses.
- **URL Shortener & Analytics (`src/urlStore.js`)**: Base62 short codes, validated custom aliases (`3-32` chars), optional TTL expiration (`410 Gone`), and click/referrer logs.
- **Built-In Interactive Dashboard (`public/index.html`)**: Create short links, inspect remaining bucket tokens, and run a 5-request burst test directly in the browser.
- **Automated Integration Tests (`tests/rateguard.test.js`)**: Built with `node:test` using deterministic clock injection to test rate exhaustion and token refill.

## API Endpoints

- `GET /api/health` — Gateway health and limiter configuration
- `GET /api/ratelimit/status` — Current token-bucket inspection for the caller
- `GET /api/links` — List shortened URLs
- `POST /api/links` — Create a short URL (`{ targetUrl, customCode?, ttlSeconds? }`)
- `GET /api/links/:code/stats` — Inspect click count and recent referrers
- `DELETE /api/links/:code` — Delete a shortened link
- `GET /:code` — `302` redirect to destination URL and record click telemetry

## Quick Start

```bash
cp .env.example .env
npm test
npm start
```

Open `http://localhost:4000` in your browser.
