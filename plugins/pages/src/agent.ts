/**
 * Pages' files for agents (PEN-296 T5): its guide (the kind's `agentGuide`, `app/guide.md`) and
 * its code tool `check_page` (`app/tools/check.js`), kept here so every host bundles them; the
 * plug-ins test writes and checks the files beside the manifest from these.
 */

/** How to make a good page: what agents read in the page tools' words. */
export const PAGE_GUIDE = `A page is a small web app kept in the notebook as one item: its HTML, CSS and JavaScript files, shown in Penmoss in a sealed-off frame.
- Start from index.html. page.json is optional: {"entry": "index.html", "width": "desktop", "permissions": ["bases", "notes", "tags"], "network": ["api.example.com"]}. Leave out what the page doesn't need; "width": "desktop" draws it 1280 px wide and scales it on a phone.
- Keep everything the page loads in its own files: copy a library into the page (lib/chart.js) rather than loading it from a CDN. Name files by relative paths (app.js, css/style.css), never absolute ones.
- A page reaches only the hosts page.json's network names, and only once the person allows it; it can't load anything else from the internet.
- window.penmoss gives a page the notebook's data page.json asks for, once the person allows it: penmoss.bases.query(baseId, view?) and penmoss.bases.watch(baseId, onRows) ("bases"), penmoss.notes.search(text) and penmoss.notes.read(noteId) ("notes"), penmoss.tags.list() ("tags"). A call it wasn't allowed rejects with an error named NotAllowed: show the person what to allow instead of failing silently. penmoss.storage.set(value) and get() keep the page's own data.
- Change one file at a time with edit_page_file, then run check_page: it lists files the page names but doesn't have, and hosts it loads that page.json doesn't ask for.
- A comment on the page may be on lines of a file or on an element of it: its thread's on says which file, the lines now, or the element's CSS selector and text. Change that place, then reply to say what you changed.`;

/** check_page: what a page names that it doesn't have. Runs in QuickJS, on the page's files. */
export const CHECK_PAGE = `// check_page (Pages, PEN-296 T5): what a page names that it doesn't have.
export default function check({ files, attachments }) {
  const have = new Set([...Object.keys(files), ...attachments]);
  const problems = [];
  let settings = {};
  if (files['page.json'] !== undefined) {
    try {
      settings = JSON.parse(files['page.json']);
    } catch (error) {
      problems.push('page.json is not JSON: ' + error.message);
    }
  }
  const entry = typeof settings.entry === 'string' ? settings.entry : 'index.html';
  if (!have.has(entry)) problems.push('Its entry, ' + entry + ', is missing.');
  const allowed = new Set(Array.isArray(settings.network) ? settings.network : []);
  const missing = new Map();
  const hosts = new Map();
  const dir = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '');
  const resolve = (from, ref) => {
    const parts = (dir(from) + ref).split('/');
    const out = [];
    for (const part of parts) {
      if (part === '.' || part === '') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    return out.join('/');
  };
  const note = (from, ref) => {
    const clean = ref.trim().split('#')[0].split('?')[0];
    if (!clean || clean.startsWith('data:') || clean.startsWith('blob:') || clean.startsWith('mailto:') || clean.startsWith('#')) return;
    const absolute = /^(https?:)?\\/\\//i.exec(clean);
    if (absolute) {
      const host = clean.replace(/^(https?:)?\\/\\//i, '').split('/')[0].toLowerCase();
      if (!allowed.has(host)) hosts.set(host, from);
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return;
    const path = clean.startsWith('/') ? clean.slice(1) : resolve(from, clean);
    if (!have.has(path)) missing.set(path, from);
  };
  for (const [path, text] of Object.entries(files)) {
    if (/\\.html?$/i.test(path)) {
      for (const match of text.matchAll(/\\b(?:src|href)\\s*=\\s*["']([^"']+)["']/gi)) note(path, match[1]);
    }
    if (/\\.(css|html?)$/i.test(path)) {
      for (const match of text.matchAll(/url\\(\\s*["']?([^"')]+)["']?\\s*\\)/gi)) note(path, match[1]);
    }
    if (/\\.(m?js|html?)$/i.test(path)) {
      for (const match of text.matchAll(/(?:import|from)\\s*\\(?\\s*["']([^"']+)["']/g)) note(path, match[1]);
      for (const match of text.matchAll(/fetch\\(\\s*["'](https?:\\/\\/[^"']+)["']/g)) note(path, match[1]);
    }
  }
  for (const [path, from] of missing) problems.push(from + ' names ' + path + ', which the page doesn\\u2019t have.');
  for (const [host, from] of hosts) {
    problems.push(from + ' loads from ' + host + ', which page.json\\u2019s network doesn\\u2019t ask for: add it there, or keep the file in the page.');
  }
  return problems.length === 0 ? 'Nothing missing: every file the page names is there.' : problems.join('\\n');
}
`;
