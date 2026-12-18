let stories = [];
let newCover = '';   // data URL of a newly chosen cover (resized in the browser)

function show(view) {
  $('#loginView').classList.toggle('d-none', view !== 'login');
  $('#dashView').classList.toggle('d-none', view !== 'dash');
  $('#topActions').classList.toggle('d-none', view !== 'dash');
}
function say(text, ok = true) {
  const m = $('#msg'); m.textContent = text; m.className = 'small mb-2 ' + (ok ? 'text-success' : 'text-danger');
}
const post = (url, method, body) => api(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// ----- login -----
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await post('/api/admin/login', 'POST', { password: $('#pw').value });
    $('#pw').value = ''; $('#loginErr').textContent = '';
    await loadDash();
  } catch (err) { $('#loginErr').textContent = err.message; }
};
$('#logout').onclick = async () => { await api('/api/admin/logout', { method: 'POST' }); show('login'); };

// ----- list -----
async function loadDash() {
  try {
    if (!(await api('/api/admin/check')).admin) return show('login');
    stories = await api('/api/stories');
  } catch (e) { return show('login'); }
  show('dash');
  $('#list').innerHTML = stories.length ? stories.map(s => `
    <div class="d-flex gap-3 align-items-center py-2 border-bottom">
      ${s.cover ? `<img class="thumb" src="${esc(s.cover)}" alt="">` : `<div class="thumb" style="background:${fallbackColors(s.title)}"></div>`}
      <div class="flex-grow-1" style="min-width:0">
        <div class="fw-semibold text-truncate">${esc(s.title)}</div>
        <div class="small text-muted">${new Date(s.updatedAt).toLocaleDateString()}</div>
      </div>
      <button class="btn btn-sm btn-outline-teal" data-edit="${s.id}">Edit</button>
      <button class="btn btn-sm btn-outline-danger" data-del="${s.id}">Delete</button>
    </div>`).join('') : '<p class="text-muted mb-0">No stories yet. Add your first one using the form.</p>';
}
$('#list').onclick = async (e) => {
  const edit = e.target.dataset.edit, del = e.target.dataset.del;
  if (edit) {
    try { startEdit(await api('/api/stories/' + edit)); } catch (err) { say(err.message, false); }
  }
  if (del) {
    const s = stories.find(x => x.id === del);
    if (!confirm(`Delete "${s.title}"? This cannot be undone.`)) return;
    try { await api('/api/admin/stories/' + del, { method: 'DELETE' }); if ($('#editId').value === del) resetForm(); await loadDash(); say('Deleted.'); }
    catch (err) { say(err.message, false); }
  }
};

// ----- form -----
function showStructure() {
  const st = StoryFormat.parseStory($('#content').value);
  $('#structure').textContent = st.structured
    ? 'Reader will see: ' + [st.parts.length ? st.parts.length + ' part' + (st.parts.length === 1 ? '' : 's') : '', st.chapters.length + ' chapter' + (st.chapters.length === 1 ? '' : 's'), st.tables ? st.tables + ' table' + (st.tables === 1 ? '' : 's') : ''].filter(Boolean).join(', ') + '.'
    : ($('#content').value.trim() ? 'No parts or chapters marked: readers will see one long page.' : '');
}
$('#content').addEventListener('input', () => { clearTimeout(showStructure.t); showStructure.t = setTimeout(showStructure, 300); });

function resetForm() {
  $('#storyForm').reset(); $('#editId').value = ''; newCover = '';
  $('#formTitle').textContent = 'New story';
  $('#coverPreview').classList.add('d-none'); $('#removeWrap').classList.add('d-none');
  say(''); showStructure();
}
function startEdit(s) {
  resetForm();
  $('#editId').value = s.id; $('#formTitle').textContent = 'Edit story';
  $('#title').value = s.title; $('#description').value = s.description; $('#content').value = s.content; showStructure();
  if (s.cover) { $('#coverPreview').src = s.cover; $('#coverPreview').classList.remove('d-none'); $('#removeWrap').classList.remove('d-none'); }
  scrollTo({ top: 0, behavior: 'smooth' });
}
$('#newBtn').onclick = resetForm;
$('#cancelBtn').onclick = resetForm;

// Shrink the cover in the browser so it is small and fast for readers (max 600x900).
$('#cover').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 600 / bmp.width, 900 / bmp.height);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    newCover = c.toDataURL('image/jpeg', 0.85);
    $('#coverPreview').src = newCover; $('#coverPreview').classList.remove('d-none');
  } catch { newCover = ''; say('That image could not be read. Try a JPG or PNG.', false); }
};

// ----- Word / PDF import (done in the browser) -----
function tidy(t) { return t.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); }

async function pdfToText(buf) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const lines = [];                                   // { text, gap }
  for (let p = 1; p <= pdf.numPages; p++) {
    const items = (await (await pdf.getPage(p)).getTextContent()).items;
    let cur = null, prevY = null;
    for (const it of items) {
      const y = it.transform[5];
      if (cur && Math.abs(y - cur.y) < 2.5) cur.text += it.str;
      else { if (cur) lines.push(cur); cur = { text: it.str, y, gap: prevY === null ? 0 : prevY - y }; prevY = y; }
    }
    if (cur) lines.push(cur);
    if (lines.length) lines[lines.length - 1].pageEnd = true;
  }
  const gaps = lines.map(l => l.gap).filter(g => g > 0).sort((a, b) => a - b);
  const normalGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
  const lens = lines.map(l => l.text.trim().length).filter(Boolean).sort((a, b) => a - b);
  const typical = lens.length ? lens[Math.floor(lens.length * 0.9)] : 0;
  const paras = []; let cur = '';
  lines.forEach((l, i) => {
    const t = l.text.trim();
    if (!t) { if (cur) paras.push(cur); cur = ''; return; }
    if (cur && normalGap && l.gap > normalGap * 1.45) { paras.push(cur); cur = ''; }   // bigger gap = new paragraph
    cur = cur ? (/[a-z]-$/.test(cur) ? cur.slice(0, -1) : cur + ' ') + t : t;
    if (/[.!?…"”’')\]]$/.test(t) && t.length < typical * 0.8) { paras.push(cur); cur = ''; } // short last line
  });
  if (cur) paras.push(cur);
  return paras.join('\n\n');
}

$('#docFile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  say('Reading ' + f.name + '…');
  try {
    const ext = f.name.split('.').pop().toLowerCase();
    const buf = await f.arrayBuffer();
    let text;
    if (ext === 'docx') {
      try { text = tidy(await StoryImport.docx(buf)); }
      catch (err) { console.warn('Structured import failed, using plain text', err); text = tidy((await mammoth.extractRawText({ arrayBuffer: buf })).value); }
    }
    else if (ext === 'pdf') text = tidy(await pdfToText(new Uint8Array(buf)));
    else throw new Error('Please choose a .docx or .pdf file. (For old .doc files, open in Word and Save As .docx.)');
    if (!text) throw new Error('No text found. Scanned PDFs (pictures of pages) cannot be read.');
    $('#content').value = text; showStructure();
    if (!$('#title').value.trim()) $('#title').value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    const st = StoryFormat.parseStory(text);
    say(st.structured ? `Imported ${st.parts.length ? st.parts.length + ' parts, ' : ''}${st.chapters.length} chapters${st.tables ? ', ' + st.tables + ' table' + (st.tables > 1 ? 's' : '') : ''}. Check the text, add a cover, then save.` : 'Imported. No parts or chapters were found (the file has no Heading styles), so readers will see one long page. Check the text, add a cover, then save.');
  } catch (err) { say(err.message || 'Could not read that file.', false); }
};

// ----- save -----
$('#storyForm').onsubmit = async (e) => {
  e.preventDefault();
  const id = $('#editId').value;
  const body = { title: $('#title').value, description: $('#description').value, content: $('#content').value };
  if (newCover) body.cover = newCover;
  if ($('#removeCover').checked && !newCover) body.removeCover = true;
  $('#saveBtn').disabled = true;
  try {
    await post(id ? '/api/admin/stories/' + id : '/api/admin/stories', id ? 'PUT' : 'POST', body);
    resetForm(); await loadDash(); say(id ? 'Changes saved.' : 'Story published. It now shows on the main page.');
  } catch (err) { say(err.message, false); if (err.status === 401) show('login'); }
  $('#saveBtn').disabled = false;
};

loadDash();
