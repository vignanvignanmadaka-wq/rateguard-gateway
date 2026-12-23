import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const BASE62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ALIAS_RE = /^[a-zA-Z0-9_-]{3,32}$/;
const RESERVED_ALIASES = new Set(['api', 'health', 'static', 'favicon.ico']);

export function validateTargetUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  return parsed.toString();
}

export class UrlStore {
  constructor({ dataFile } = {}) {
    this.dataFile = dataFile ? path.resolve(dataFile) : null;
    this.links = new Map();
    if (this.dataFile) {
      this._load();
    }
  }

  _load() {
    if (!fs.existsSync(this.dataFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
      for (const item of raw.links || []) {
        this.links.set(item.code, item);
      }
    } catch {
      // Start clean if persisted JSON was corrupted.
      this.links.clear();
    }
  }

  _save() {
    if (!this.dataFile) return;
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const payload = { links: Array.from(this.links.values()) };
    fs.writeFileSync(this.dataFile, JSON.stringify(payload, null, 2), 'utf8');
  }

  _generateCode(length = 6) {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const bytes = crypto.randomBytes(length);
      let code = '';
      for (let i = 0; i < length; i += 1) {
        code += BASE62[bytes[i] % BASE62.length];
      }
      if (!this.links.has(code) && !RESERVED_ALIASES.has(code)) {
        return code;
      }
    }
    throw new Error('Unable to generate unique short code');
  }

  create({ targetUrl, customCode, ttlSeconds }) {
    const normalizedUrl = validateTargetUrl(targetUrl);
    if (!normalizedUrl) {
      return { error: 'Please provide a valid http:// or https:// URL.', status: 400 };
    }

    let code;
    if (customCode) {
      const trimmed = customCode.trim();
      if (!ALIAS_RE.test(trimmed) || RESERVED_ALIASES.has(trimmed.toLowerCase())) {
        return {
          error: 'Custom alias must be 3-32 characters (letters, numbers, -, _) and not reserved.',
          status: 400,
        };
      }
      if (this.links.has(trimmed)) {
        return { error: `Short code '${trimmed}' is already in use.`, status: 409 };
      }
      code = trimmed;
    } else {
      code = this._generateCode();
    }

    const nowMs = Date.now();
    const expiresAt =
      ttlSeconds && Number(ttlSeconds) > 0
        ? new Date(nowMs + Number(ttlSeconds) * 1000).toISOString()
        : null;

    const record = {
      code,
      targetUrl: normalizedUrl,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt,
      clicks: 0,
      lastAccessedAt: null,
      recentReferrers: [],
    };
    this.links.set(code, record);
    this._save();
    return { link: record };
  }

  list() {
    return Array.from(this.links.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  get(code) {
    const record = this.links.get(code);
    if (!record) return null;
    if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
      return { ...record, expired: true };
    }
    return { ...record, expired: false };
  }

  recordHit(code, referrer = 'direct') {
    const record = this.links.get(code);
    if (!record) return null;
    if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
      return { expired: true };
    }
    record.clicks += 1;
    record.lastAccessedAt = new Date().toISOString();
    const refLabel = referrer || 'direct';
    record.recentReferrers = [
      { referrer: refLabel, at: record.lastAccessedAt },
      ...record.recentReferrers.slice(0, 9),
    ];
    this._save();
    return { expired: false, link: record };
  }

  delete(code) {
    const existed = this.links.delete(code);
    if (existed) this._save();
    return existed;
  }
}
