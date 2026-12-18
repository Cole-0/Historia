// Storage: Upstash Redis on Vercel. When running on your own computer with no
// database connected, it falls back to a local file (data/dev-db.json) for testing.
const fs = require('fs');
const path = require('path');

const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

let db;
if (url && token) {
  const { Redis } = require('@upstash/redis');
  const r = new Redis({ url, token });
  db = {
    get: (k) => r.get(k),
    set: (k, v) => r.set(k, v),
    del: (k) => r.del(k),
    count: async (k) => Number((await r.get(k)) || 0),
    hit: async (k, ttl) => { const n = await r.incr(k); if (n === 1) await r.expire(k, ttl); return n; }
  };
} else if (!process.env.VERCEL) {
  const file = path.join(__dirname, '..', 'data', 'dev-db.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const save = (o) => fs.writeFileSync(file, JSON.stringify(o));
  db = {
    get: async (k) => load()[k] ?? null,
    set: async (k, v) => { const o = load(); o[k] = v; save(o); },
    del: async (k) => { const o = load(); delete o[k]; save(o); },
    count: async (k) => { const e = load()[k]; return e && e.exp > Date.now() ? e.n : 0; },
    hit: async (k, ttl) => { const o = load(); const e = o[k]; const n = e && e.exp > Date.now() ? e.n + 1 : 1;
      o[k] = { n, exp: e && e.exp > Date.now() ? e.exp : Date.now() + ttl * 1000 }; save(o); return n; }
  };
} else {
  const fail = () => { throw Object.assign(new Error('Storage is not connected yet. In Vercel open Storage, add Upstash Redis, connect it to this project, then redeploy.'), { status: 500 }); };
  db = { get: fail, set: fail, del: fail, count: fail, hit: fail };
}
module.exports = db;
