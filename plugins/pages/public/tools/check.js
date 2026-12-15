// check_page (Pages, PEN-296 T5, PEN-342): what a page names that it doesn't have.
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
    const absolute = /^(https?:)?\/\//i.exec(clean);
    if (absolute) {
      const host = clean.replace(/^(https?:)?\/\//i, '').split('/')[0].toLowerCase();
      if (!allowed.has(host)) hosts.set(host, from);
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return;
    const path = clean.startsWith('/') ? clean.slice(1) : resolve(from, clean);
    if (isModule ? !hasModule(path) : !have.has(path)) missing.set(path, from);
  };
  for (const [path, text] of Object.entries(files)) {
    if (/\.html?$/i.test(path)) {
      for (const match of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) note(path, match[1], false);
    }
    if (/\.(css|html?)$/i.test(path)) {
      for (const match of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) note(path, match[1], false);
    }
    if (/\.(m?js|jsx|tsx?|html?)$/i.test(path)) {
      for (const match of text.matchAll(/(?:import|from)\s*\(?\s*["']([^"']+)["']/g)) note(path, match[1], true);
      for (const match of text.matchAll(/fetch\(\s*["'](https?:\/\/[^"']+)["']/g)) note(path, match[1], false);
    }
  }
  for (const [path, from] of missing) problems.push(from + ' names ' + path + ', which the page doesn\u2019t have.');
  for (const [host, from] of hosts) {
    problems.push(from + ' loads from ' + host + ', which page.json\u2019s network doesn\u2019t ask for: add it there, or keep the file in the page.');
  }
  return problems.length === 0 ? 'Nothing missing: every file the page names is there.' : problems.join('\n');
}
