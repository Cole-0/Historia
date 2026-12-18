// My Stories — tiny server: serves the site, protects the admin API with a password,
// imports .docx/.pdf text, and saves stories to data/stories.json.
const express = require('express');
const multer = require('multer');
const mammoth = require('mammoth');
const { PDFParse } = require('pdf-parse');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
// >>> SET YOUR PASSWORD: run with  ADMIN_PASSWORD="your-secret"  (see README.txt)
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me-now';

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'stories.json');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, '[]');

const readDb = () => JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
const writeDb = (list) => {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, DB_FILE);
};

// ---------- login sessions ----------
const sessions = new Map();            // token -> expiry time
const SESSION_MS = 8 * 60 * 60 * 1000; // 8 hours
const failures = new Map();            // ip -> { count, until }

const getCookie = (req, name) => {
  const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
};
const isAdmin = (req) => {
  const t = getCookie(req, 'sid');
  const exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
};
const requireAdmin = (req, res, next) =>
  isAdmin(req) ? next() : res.status(401).json({ error: 'Please log in first.' });

const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

// ---------- uploads ----------
const coverUpload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) =>
      cb(null, crypto.randomBytes(12).toString('hex') + path.extname(file.originalname).toLowerCase())
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    cb(null, /\.(jpe?g|png|webp|gif)$/i.test(file.originalname) && file.mimetype.startsWith('image/'))
});
const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// ---------- helpers ----------
function tidyText(raw) {
  return raw.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// PDFs only store lines, not paragraphs. Join lines back into paragraphs:
// a new paragraph starts after a blank line, or after a short line that ends a sentence.
function reflowPdf(raw) {
  const text = tidyText(raw.replace(/^-- \d+ of \d+ --$/gm, ''));
  const lines = text.split('\n').map(l => l.trim());
  const lens = lines.filter(Boolean).map(l => l.length).sort((a, b) => a - b);
  const typical = lens.length ? lens[Math.floor(lens.length * 0.9)] : 0;
  const paras = []; let cur = '';
  lines.forEach((line, i) => {
    if (!line) { if (cur) paras.push(cur); cur = ''; return; }
    cur = cur ? (/[a-z]-$/.test(cur) ? cur.slice(0, -1) : cur + ' ') + line : line;
    const endsSentence = /[.!?…"”’')\]]$/.test(line);
    if (endsSentence && line.length < typical * 0.8) { paras.push(cur); cur = ''; }
  });
  if (cur) paras.push(cur);
  return paras.join('\n\n');
}
const publicView = ({ content, ...rest }) => ({ ...rest, words: content.split(/\s+/).filter(Boolean).length });
const removeCoverFile = (cover) => {
  if (cover && cover.startsWith('/uploads/')) fs.rm(path.join(UPLOAD_DIR, path.basename(cover)), () => {});
};

const app = express();
app.use(express.json());
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, 'public')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

// ---------- public API ----------
app.get('/api/stories', (req, res) => {
  const list = readDb().sort((a, b) => b.createdAt - a.createdAt).map(publicView);
  res.json(list);
});
app.get('/api/stories/:id', (req, res) => {
  const s = readDb().find(x => x.id === req.params.id);
  s ? res.json(s) : res.status(404).json({ error: 'Story not found.' });
});

// ---------- admin API ----------
app.post('/api/admin/login', (req, res) => {
  const ip = req.ip;
  const f = failures.get(ip);
  if (f && f.until > Date.now()) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes and try again.' });
  if (!safeEqual(req.body.password || '', ADMIN_PASSWORD)) {
    const count = (f ? f.count : 0) + 1;
    failures.set(ip, { count, until: count >= 5 ? Date.now() + 15 * 60 * 1000 : 0 });
    return res.status(401).json({ error: 'Wrong password.' });
  }
  failures.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_MS);
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => {
  sessions.delete(getCookie(req, 'sid'));
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});
app.get('/api/admin/check', (req, res) => res.json({ admin: isAdmin(req) }));

// Read a Word/PDF file and return its text (admin reviews it before saving).
app.post('/api/admin/import', requireAdmin, docUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file received.' });
  const ext = path.extname(req.file.originalname).toLowerCase();
  try {
    let text;
    if (ext === '.docx') text = tidyText((await mammoth.extractRawText({ buffer: req.file.buffer })).value);
    else if (ext === '.pdf') {
      const parser = new PDFParse({ data: new Uint8Array(req.file.buffer) });
      try { text = reflowPdf((await parser.getText()).text); } finally { await parser.destroy(); }
    }
    else return res.status(400).json({ error: 'Please choose a .docx or .pdf file. (Old .doc files: open in Word and Save As .docx.)' });
    if (!text) return res.status(422).json({ error: 'No text found. Scanned PDFs (images of pages) cannot be read.' });
    res.json({ text, title: path.basename(req.file.originalname, ext).replace(/[_-]+/g, ' ') });
  } catch (e) {
    res.status(422).json({ error: 'Could not read that file.' });
  }
});

app.get('/api/admin/stories', requireAdmin, (req, res) => res.json(readDb().sort((a, b) => b.createdAt - a.createdAt)));

app.post('/api/admin/stories', requireAdmin, coverUpload.single('cover'), (req, res) => {
  const { title = '', description = '', content = '' } = req.body;
  if (!title.trim() || !content.trim()) return res.status(400).json({ error: 'A title and the story text are required.' });
  const story = {
    id: crypto.randomBytes(6).toString('hex'),
    title: title.trim(), description: description.trim(), content: tidyText(content),
    cover: req.file ? '/uploads/' + req.file.filename : '',
    createdAt: Date.now(), updatedAt: Date.now()
  };
  const list = readDb(); list.push(story); writeDb(list);
  res.json(publicView(story));
});

app.put('/api/admin/stories/:id', requireAdmin, coverUpload.single('cover'), (req, res) => {
  const list = readDb();
  const s = list.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Story not found.' });
  const { title = s.title, description = s.description, content = s.content, removeCover } = req.body;
  if (!title.trim() || !content.trim()) return res.status(400).json({ error: 'A title and the story text are required.' });
  s.title = title.trim(); s.description = description.trim(); s.content = tidyText(content); s.updatedAt = Date.now();
  if (req.file) { removeCoverFile(s.cover); s.cover = '/uploads/' + req.file.filename; }
  else if (removeCover === 'true') { removeCoverFile(s.cover); s.cover = ''; }
  writeDb(list);
  res.json(publicView(s));
});

app.delete('/api/admin/stories/:id', requireAdmin, (req, res) => {
  const list = readDb();
  const s = list.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Story not found.' });
  removeCoverFile(s.cover);
  writeDb(list.filter(x => x.id !== s.id));
  res.json({ ok: true });
});

app.use((err, req, res, next) => res.status(400).json({ error: err.message || 'Something went wrong.' }));

app.listen(PORT, () => {
  console.log(`Site running at http://localhost:${PORT}`);
  console.log(`Admin page:      http://localhost:${PORT}/admin`);
  if (ADMIN_PASSWORD === 'change-me-now') console.log('WARNING: set ADMIN_PASSWORD before putting this online.');
});
