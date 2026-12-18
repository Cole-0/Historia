// Turns a Word (.docx) file into the story text format (see story-format.js).
// Uses Word's own styles: Heading 1 = part, Heading 2 = chapter, tables stay tables.
(function (root) {
  const SEP = ' · ';
  const ORNAMENT = /^[\s\u00a0❖✦✧✶✷◆◇•·*~_=\-–—#]+$/;
  const escMd = (t) => t.replace(/\*/g, '\\*');
  const words = (s) => (s.match(/\S+/g) || []).length;

  function wrap(inner, mark) {
    const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return m[2] ? m[1] + mark + m[2] + mark + m[3] : inner;
  }
  function inline(node) {
    let out = '';
    node.childNodes.forEach(n => {
      if (n.nodeType === 3) out += escMd(n.nodeValue);
      else if (n.nodeType === 1) {
        const tag = n.tagName.toLowerCase();
        if (tag === 'br') out += '\n';
        else if (tag === 'img') return;
        else {
          const inner = inline(n);
          out += (tag === 'strong' || tag === 'b') ? wrap(inner, '**') : (tag === 'em' || tag === 'i') ? wrap(inner, '*') : inner;
        }
      }
    });
    return out;
  }
  const clean = (s) => s.replace(/\u00a0/g, ' ').replace(/\*\*\*\*/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
  const guard = (s) => s.replace(/^([#>|])/, '\\$1').replace(/^-(\s)/, '\\-$1');   // stop a paragraph being read as a mark
  const para = (el) => clean(inline(el));
  const plainText = (el) => el.textContent.replace(/\s+/g, ' ').trim();
  function allBold(el) {
    if (!plainText(el)) return false;
    let ok = true;
    const walk = (n, b) => {
      if (n.nodeType === 3) { if (n.nodeValue.trim() && !b) ok = false; return; }
      const t = n.tagName ? n.tagName.toLowerCase() : '';
      n.childNodes.forEach(c => walk(c, b || t === 'strong' || t === 'b'));
    };
    walk(el, false);
    return ok;
  }

  function tableToText(tbl) {
    const rows = [...tbl.querySelectorAll('tr')].map(tr => {
      const cells = [...tr.children].filter(c => /^t[dh]$/i.test(c.tagName)).map(td => {
        const ps = [...td.querySelectorAll(':scope > p')];
        const txt = ps.length ? ps.map(para).filter(Boolean).join(' ') : clean(inline(td));
        const span = parseInt(td.getAttribute('colspan') || '1', 10);
        return [txt.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')].concat(Array(Math.max(0, span - 1)).fill(''));
      }).flat();
      return { cells, th: [...tr.children].some(c => c.tagName.toLowerCase() === 'th') };
    }).filter(r => r.cells.some(Boolean));
    if (!rows.length) return '';
    const width = Math.max(...rows.map(r => r.cells.length));
    const line = (r) => '| ' + r.cells.concat(Array(width - r.cells.length).fill('')).join(' | ') + ' |';
    const out = rows.map(line);
    if (rows[0].th) out.splice(1, 0, '| ' + Array(width).fill('---').join(' | ') + ' |');
    return out.join('\n');
  }

  function htmlToStoryText(html) {
    const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
    const kids = [...doc.body.children];
    const hasH2 = kids.some(k => k.tagName === 'H2');
    const blocks = [];                       // { head?: true, text }
    let afterHead = false;
    for (let i = 0; i < kids.length; i++) {
      const el = kids[i], tag = el.tagName.toLowerCase();
      if (/^h[1-3]$/.test(tag)) {
        let text = plainText(el);
        if (!text) continue;
        let level = +tag[1];
        if (level < 3) {
          const nx = kids[i + 1];
          if (nx && nx.tagName === 'P' && allBold(nx)) { text += SEP + plainText(nx); i++; }       // bold line under a heading = its title
          if (level === 1 && !hasH2) level = 2;                                                    // only Heading 1 used: those are chapters
        }
        blocks.push({ head: true, text: '#'.repeat(level) + ' ' + text });
        afterHead = true;
        // a lone decorative mark right under a heading is dropped (the reader draws its own)
        const ox = kids[i + 1];
        if (ox && ox.tagName === 'P' && plainText(ox) && ORNAMENT.test(plainText(ox))) i++;
        continue;
      }
      if (tag === 'table') { const t = tableToText(el); if (t) blocks.push({ text: t }); continue; }
      if (tag === 'ul' || tag === 'ol') { const t = [...el.children].map(li => '- ' + clean(inline(li))).join('\n'); if (t) blocks.push({ text: t }); continue; }
      if (tag === 'blockquote') { const t = para(el); if (t) blocks.push({ text: t.split('\n').map(l => '> ' + l).join('\n') }); continue; }
      if (tag === 'p') {
        const pt = plainText(el);
        if (!pt) continue;
        if (ORNAMENT.test(pt)) { blocks.push({ text: '***' }); continue; }
        blocks.push({ text: guard(para(el)) });
      }
    }
    // Text before the first heading (title page, contents list) is dropped when it is short.
    const first = blocks.findIndex(b => b.head);
    if (first > 0 && words(blocks.slice(0, first).map(b => b.text).join(' ')) < 60) blocks.splice(0, first);
    // a scene break straight after a heading, or twice in a row, is noise
    const out = blocks.filter((b, i) => !(b.text === '***' && (i === 0 || blocks[i - 1].head || blocks[i - 1].text === '***')));
    return out.map(b => b.text).join('\n\n');
  }

  async function docx(arrayBuffer) {
    const opts = {
      styleMap: ["p[style-name='Epigraph'] => blockquote.epigraph:fresh"],
      transformDocument: mammoth.transforms.paragraph(p => {
        const ind = p.indent || {};
        const indented = ind.start || ind.end || ind.left || ind.right;
        return (p.alignment === 'center' && indented && !/^heading/i.test(p.styleName || ''))
          ? Object.assign({}, p, { styleName: 'Epigraph', styleId: 'Epigraph' }) : p;      // centred + indented = epigraph
      }),
      convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' }))
    };
    const r = await mammoth.convertToHtml({ arrayBuffer }, opts);
    return htmlToStoryText(r.value);
  }
  root.StoryImport = { docx, htmlToStoryText };
})(window);
