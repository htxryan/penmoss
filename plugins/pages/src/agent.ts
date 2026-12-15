/**
 * Pages' files for agents (PEN-296 T5, PEN-342): its guide (the kind's `agentGuide`,
 * `app/guide.md`) and its code tool `check_page` (`app/tools/check.js`), kept here so every host
 * bundles them; the plugins test writes and checks the files beside the manifest from these.
 */

/** How to make a good page: what agents read in the page tools' words. */
export const PAGE_GUIDE = `A page is a small web app kept in the notebook as one item: HTML/CSS/JS or single-file React/JSX, shown in Penmoss in a sealed-off frame.
- Start from index.html, OR drop in App.jsx / App.tsx (no index.html needed) for automatic React 19 + Tailwind CSS + lucide-react + recharts offline with zero CDN requests. page.json is optional: {"entry": "App.jsx", "width": "desktop", "runtime": "react", "tailwind": true, "permissions": ["bases", "notes", "tags", "chat"], "network": ["api.example.com"]}.
- Built-in offline libraries for React/JSX pages: react, react-dom, react-dom/client, lucide-react, recharts. Keep any other library in the page's own files (lib/foo.js) and use relative paths, never CDNs unless page.json's network asks for the host.
- Persistent CRDT state (syncs offline across Mac, Android and Web into penmoss-data.json without reloading the page):
  - Claude Artifacts API: window.storage.get(key), set(key, value), delete(key), list(prefix?).
  - Penmoss JSON API: penmoss.storage.get(key), set(key, value), delete(key), list(prefix?), onChange(cb), and structured collections via penmoss.storage.collection('responses').add(row) / update(id, patch) / delete(id) / list(query?) / watch(cb).
  - Agents read/write user answers cleanly with read_page_data and write_page_data (or penmoss page data).
- Notebook data & Page Chat (ask in page.json's permissions; rejects with NotAllowed until allowed): penmoss.bases.query(baseId, view?), penmoss.bases.watch(baseId, onRows) ("bases"), penmoss.notes.search(text), penmoss.notes.read(noteId) ("notes"), penmoss.tags.list() ("tags"), and penmoss.chat.send(message) / status() ("chat", to notify the connected Page Chat session when a user submits a form).
- Change one file at a time with edit_page_file, then run check_page and preview_page to verify.
- A comment on the page may be on lines of a file or on an element of it: its thread's on says which file, the lines now, or the element's CSS selector and text. Change that place, then reply to say what you changed.`;

/** check_page: what a page names that it doesn't have. Runs in QuickJS, on the page's files. */
export const CHECK_PAGE = `// check_page (Pages, PEN-296 T5, PEN-342): what a page names that it doesn't have.
export default function check({ files, attachments }) {
  const have = new Set([...Object.keys(files), ...attachments]);
  const BUILTINS = new Set([
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    'lucide-react',
    'recharts',
  ]);
  const MOD_EXTS = ['.tsx', '.ts', '.jsx', '.js', '.mjs'];
  const problems = [];
  let settings = {};
  if (files['page.json'] !== undefined) {
    try {
      settings = JSON.parse(files['page.json']);
    } catch (error) {
      problems.push('page.json is not JSON: ' + error.message);
    }
  }
  const defaultEntry = have.has('index.html')
    ? 'index.html'
    : have.has('App.tsx')
      ? 'App.tsx'
      : have.has('App.jsx')
        ? 'App.jsx'
        : 'index.html';
  const entry = typeof settings.entry === 'string' ? settings.entry : defaultEntry;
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
  const hasModule = (path) => {
    if (have.has(path)) return true;
    for (const ext of MOD_EXTS) {
      if (have.has(path + ext) || have.has(path + '/index' + ext)) return true;
    }
    return false;
  };
  const note = (from, ref, isModule) => {
    const clean = ref.trim().split('#')[0].split('?')[0];
    if (!clean || clean.startsWith('data:') || clean.startsWith('blob:') || clean.startsWith('mailto:') || clean.startsWith('#')) return;
    if (isModule && BUILTINS.has(clean)) return;
    const absolute = /^(https?:)?\\/\\//i.exec(clean);
    if (absolute) {
      const host = clean.replace(/^(https?:)?\\/\\//i, '').split('/')[0].toLowerCase();
      if (!allowed.has(host)) hosts.set(host, from);
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return;
    const path = clean.startsWith('/') ? clean.slice(1) : resolve(from, clean);
    if (isModule ? !hasModule(path) : !have.has(path)) missing.set(path, from);
  };
  for (const [path, text] of Object.entries(files)) {
    if (/\\.html?$/i.test(path)) {
      for (const match of text.matchAll(/\\b(?:src|href)\\s*=\\s*["']([^"']+)["']/gi)) note(path, match[1], false);
    }
    if (/\\.(css|html?)$/i.test(path)) {
      for (const match of text.matchAll(/url\\(\\s*["']?([^"')]+)["']?\\s*\\)/gi)) note(path, match[1], false);
    }
    if (/\\.(m?js|jsx|tsx?|html?)$/i.test(path)) {
      for (const match of text.matchAll(/(?:import|from)\\s*\\(?\\s*["']([^"']+)["']/g)) note(path, match[1], true);
      for (const match of text.matchAll(/fetch\\(\\s*["'](https?:\\/\\/[^"']+)["']/g)) note(path, match[1], false);
    }
  }
  for (const [path, from] of missing) problems.push(from + ' names ' + path + ', which the page doesn\\u2019t have.');
  for (const [host, from] of hosts) {
    problems.push(from + ' loads from ' + host + ', which page.json\\u2019s network doesn\\u2019t ask for: add it there, or keep the file in the page.');
  }
  return problems.length === 0 ? 'Nothing missing: every file the page names is there.' : problems.join('\\n');
}
`;
