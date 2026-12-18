// My Stories — runs as one Vercel serverless function (Express).
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const db = require('../lib/db');

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SESSION_MS = 8 * 60 * 60 * 1000;
const COVER_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '4mb' }));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- login (signed cookie, so it works without server memory) ----------
const secretKey = () => crypto.createHash('sha256').update('sess|' + (process.env.SESSION_SECRET || ADMIN_PASSWORD)).digest();
const sign = (exp) => exp + '.' + crypto.createHmac('sha256', secretKey()).update(String(exp)).digest('hex');
const getCookie = (req, name) => {
  const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
};
const isAdmin = (req) => {
  if (!ADMIN_PASSWORD) return false;
  const t = getCookie(req, 'sid');
  if (!t) return false;
  const exp = Number(t.split('.')[0]);
  if (!exp || exp < Date.now()) return false;
  const a = Buffer.from(t), b = Buffer.from(sign(exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const requireAdmin = (req, res, next) => isAdmin(req) ? next() : res.status(401).json({ error: 'Please log in first.' });
const safeEqual = (a, b) => crypto.timingSafeEqual(
  crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

// ---------- helpers ----------
const tidy = (t) => String(t).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const getIndex = async () => (await db.get('stories:index')) || [];
const coverUrl = (id, v) => `/api/cover/${id}?v=${v}`;

function validate(body) {
  const title = String(body.title || '').trim().slice(0, 150);
  const description = String(body.description || '').trim().slice(0, 500);
  const content = tidy(body.content || '');
  if (!title || !content) throw Object.assign(new Error('A title and the story text are required.'), { status: 400 });
  if (body.cover && (!COVER_RE.test(body.cover) || body.cover.length > 900000))
    throw Object.assign(new Error('That cover image is not usable. Try a JPG or PNG.'), { status: 400 });
  return { title, description, content };
}

// ---------- public API ----------
app.get('/api/stories', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json((await getIndex()).sort((a, b) => b.createdAt - a.createdAt));
}));
app.get('/api/stories/:id', wrap(async (req, res) => {
  const s = await db.get('story:' + req.params.id);
  if (!s) return res.status(404).json({ error: 'Story not found.' });
  const meta = (await getIndex()).find(x => x.id === s.id) || {};
  res.set('Cache-Control', 'no-store');
  res.json({ ...s, cover: meta.cover || '' });
}));
app.get('/api/cover/:id', wrap(async (req, res) => {
  const data = await db.get('cover:' + req.params.id);
  const m = typeof data === 'string' && data.match(/^data:(image\/[a-z]+);base64,(.+)$/);
  if (!m) return res.status(404).end();
  res.set('Content-Type', m[1]);
  res.set('Cache-Control', 'public, max-age=31536000, immutable'); // URL changes whenever the cover changes
  res.send(Buffer.from(m[2], 'base64'));
}));

// ---------- admin API ----------
app.post('/api/admin/login', wrap(async (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(500).json({ error: 'ADMIN_PASSWORD is not set in Vercel yet (Settings → Environment Variables), then redeploy.' });
  const key = 'fail:' + req.ip;
  if ((await db.count(key)) >= 5) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
  if (!safeEqual(req.body.password || '', ADMIN_PASSWORD)) {
    await db.hit(key, 15 * 60);
    return res.status(401).json({ error: 'Wrong password.' });
  }
  await db.del(key);
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${sign(Date.now() + SESSION_MS)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
  res.json({ ok: true });
}));
app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/admin/check', (req, res) => res.json({ admin: isAdmin(req) }));

app.post('/api/admin/stories', requireAdmin, wrap(async (req, res) => {
  const { title, description, content } = validate(req.body);
  const id = crypto.randomBytes(6).toString('hex');
  const now = Date.now();
  if (req.body.cover) await db.set('cover:' + id, req.body.cover);
  await db.set('story:' + id, { id, title, description, content, createdAt: now, updatedAt: now });
  const meta = { id, title, description, cover: req.body.cover ? coverUrl(id, now) : '', createdAt: now, updatedAt: now, words: content.split(/\s+/).length };
  const list = await getIndex(); list.push(meta); await db.set('stories:index', list);
  res.json(meta);
}));

app.put('/api/admin/stories/:id', requireAdmin, wrap(async (req, res) => {
  const old = await db.get('story:' + req.params.id);
  if (!old) return res.status(404).json({ error: 'Story not found.' });
  const { title, description, content } = validate(req.body);
  const now = Date.now();
  const list = await getIndex();
  const meta = list.find(x => x.id === old.id) || { id: old.id, createdAt: old.createdAt, cover: '' };
  if (req.body.cover) { await db.set('cover:' + old.id, req.body.cover); meta.cover = coverUrl(old.id, now); }
  else if (req.body.removeCover) { await db.del('cover:' + old.id); meta.cover = ''; }
  await db.set('story:' + old.id, { ...old, title, description, content, updatedAt: now });
  Object.assign(meta, { title, description, updatedAt: now, words: content.split(/\s+/).length });
  if (!list.includes(meta)) list.push(meta);
  await db.set('stories:index', list);
  res.json(meta);
}));

app.delete('/api/admin/stories/:id', requireAdmin, wrap(async (req, res) => {
  const id = req.params.id;
  if (!(await db.get('story:' + id))) return res.status(404).json({ error: 'Story not found.' });
  await db.del('story:' + id); await db.del('cover:' + id);
  await db.set('stories:index', (await getIndex()).filter(x => x.id !== id));
  res.json({ ok: true });
}));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : (err.message || 'Something went wrong.') });
});

module.exports = app;

// Local testing only (not used on Vercel): npm run dev
if (require.main === module) {
  const pub = path.join(__dirname, '..', 'public');
  app.use(express.static(pub));
  app.get('/admin', (req, res) => res.sendFile(path.join(pub, 'admin.html')));
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`http://localhost:${port}   admin: http://localhost:${port}/admin`));
}
