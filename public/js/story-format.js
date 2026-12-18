// Story text format shared by the reader and the admin page.
// Stories are stored as plain text with a few simple marks, so they stay easy to read and edit:
//   # PART ONE · A Newborn World        a part      (label · title)
//   ## CHAPTER ONE · The Academy ...    a chapter   (label · title)
//   ### Heading                         a small heading inside a chapter
//   > text                              a quote / epigraph
//   *italic*   **bold**                 emphasis
//   | cell | cell |                     a table row (rows on consecutive lines)
//   ***                                 a scene break
// Older stories with none of these marks still display exactly as before.
(function (root) {
  const SEP = ' · ';
  const escHtml = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

  // **bold**, *italic*, \* for a literal asterisk
  function inline(raw) {
    let s = String(raw).replace(/\\([*#>|\-])/g, (m, c) => String.fromCharCode(0xE000 + c.charCodeAt(0)));
    s = escHtml(s)
      .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>');
    return s.replace(/[\uE000-\uE0FF]/g, ch => escHtml(String.fromCharCode(ch.charCodeAt(0) - 0xE000)));
  }
  const plain = (raw) => String(raw).replace(/\\([*#>|\-])/g, '$1').replace(/\*+/g, '');

  function splitHead(text) {
    text = text.trim();
    const i = text.indexOf(SEP);
    if (i > -1) return { label: text.slice(0, i).trim(), title: text.slice(i + SEP.length).trim() };
    if (/^(part|chapter|book|act|section|prologue|epilogue|interlude)\b/i.test(text)) return { label: text, title: '' };
    return { label: '', title: text };
  }
  // "CHAPTER TWENTY-ONE" -> "Chapter Twenty-One"
  function nice(label) {
    return label && label === label.toUpperCase() && /[A-Z]/.test(label)
      ? label.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : label;
  }
  const nameOf = (x) => [nice(x.label), x.title].filter(Boolean).join(SEP);

  function splitRow(line) {
    let s = line.trim(); if (s.startsWith('|')) s = s.slice(1); if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = []; let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
      else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; }
      else cur += s[i];
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseStory(content) {
    const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
    const hasL2 = lines.some(l => /^##\s+\S/.test(l) && !/^###/.test(l));
    const partLevel = hasL2 ? 1 : 0;           // no "##" anywhere: "#" headings are the chapters
    const parts = [], chapters = [];
    let part = null, chap = null, sawHeading = false;
    let para = [], quote = [], table = [], list = [];

    const newChapter = (label, title) => {
      chap = { index: chapters.length, label, title, part, blocks: [] };
      chapters.push(chap); if (part) part.chapters.push(chap);
    };
    const add = (b) => {
      if (!chap) { newChapter(part ? part.label : '', part ? part.title : ''); if (!sawHeading) chap.title = ''; }
      chap.blocks.push(b);
    };
    const flush = () => {
      if (para.length) { add({ t: 'p', text: para.join('\n') }); para = []; }
      if (quote.length) { add({ t: 'quote', text: quote.join('\n') }); quote = []; }
      if (list.length) { add({ t: 'list', items: list }); list = []; }
      if (table.length) {
        let rows = table.map(splitRow), header = false;
        if (rows.length > 1 && rows[1].every(c => /^:?-{2,}:?$/.test(c))) { header = true; rows.splice(1, 1); }
        add({ t: 'table', rows, header }); table = [];
      }
    };

    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      const h = line.match(/^(#{1,3})\s+(\S.*)$/);
      if (h) {
        flush();
        const level = h[1].length, head = splitHead(h[2]);
        if (level === 3) { add({ t: 'h3', text: h[2] }); continue; }
        sawHeading = true;
        if (level === 1 && partLevel === 1) {
          part = { index: parts.length, label: head.label, title: head.title, chapters: [] }; parts.push(part); chap = null;
        } else newChapter(head.label, head.title);
        continue;
      }
      if (!line.trim()) { flush(); continue; }
      if (/^(\*{3,}|-{3,}|\* \* \*|#)$/.test(line.trim())) { flush(); add({ t: 'scene' }); continue; }
      if (line.startsWith('|')) { if (!table.length) flush(); table.push(line); continue; }
      if (/^>\s?/.test(line)) { if (!quote.length) flush(); quote.push(line.replace(/^>\s?/, '')); continue; }
      if (/^[-•]\s+\S/.test(line)) { if (!list.length) flush(); list.push(line.replace(/^[-•]\s+/, '')); continue; }
      if (table.length || quote.length || list.length) flush();
      para.push(line);
    }
    flush();
    chapters.forEach((c, i) => { c.index = i; });
    const structured = sawHeading;
    if (structured && chapters[0] && !chapters[0].title && !chapters[0].label) chapters[0].title = 'Introduction';
    return { parts, chapters, structured, tables: chapters.reduce((n, c) => n + c.blocks.filter(b => b.t === 'table').length, 0) };
  }

  const isNum = (s) => /^[\d.,%+\-–\s/]+$/.test(plain(s)) && /\d/.test(s);
  const boldOnly = (s) => /^\*\*[^*].*\*\*$/.test(s.trim()) && !/\*\*.*\*\*.*\*\*/.test(s.trim());

  function renderBlocks(blocks) {
    return blocks.map((b, i) => {
      switch (b.t) {
        case 'p':
          if (boldOnly(b.text) && blocks[i + 1] && blocks[i + 1].t === 'table') return `<div class="tbl-cap">${inline(b.text)}</div>`;
          return '<p>' + inline(b.text).replace(/\n/g, '<br>') + '</p>';
        case 'quote': return '<blockquote class="epigraph">' + inline(b.text).replace(/\n/g, '<br>') + '</blockquote>';
        case 'scene': return '<p class="scene">* * *</p>';
        case 'h3': return '<h3 class="sub">' + inline(b.text) + '</h3>';
        case 'list': return '<ul class="story-list">' + b.items.map(x => '<li>' + inline(x) + '</li>').join('') + '</ul>';
        case 'table': {
          const rows = b.rows.map((r, ri) => {
            const head = b.header && ri === 0;
            const hl = !head && r.some(Boolean) && r.filter(Boolean).every(boldOnly);
            const cells = r.map(c => `<${head ? 'th' : 'td'}${isNum(c) ? ' class="num"' : ''}>${inline(c)}</${head ? 'th' : 'td'}>`).join('');
            return `<tr${hl ? ' class="hl"' : ''}>${cells}</tr>`;
          });
          const body = b.header ? `<thead>${rows[0]}</thead><tbody>${rows.slice(1).join('')}</tbody>` : `<tbody>${rows.join('')}</tbody>`;
          return `<div class="tbl-wrap"><table class="story-table">${body}</table></div>`;
        }
      }
      return '';
    }).join('');
  }

  root.StoryFormat = { SEP, parseStory, renderBlocks, inline, plain, nice, nameOf, escHtml };
})(window);
