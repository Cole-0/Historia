// Shared helpers used by every page.
const $ = (s, r = document) => r.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

// A calm gradient for stories without a cover image, picked from the title.
function fallbackColors(title) {
  let h = 0; for (const c of title) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `linear-gradient(160deg, hsl(${h} 45% 32%), hsl(${(h + 40) % 360} 50% 22%))`;
}
function readTime(words) { return Math.max(1, Math.round(words / 220)) + ' min read'; }
async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
  return data;
}
