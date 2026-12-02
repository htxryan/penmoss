// @ts-check
// The Factory UI's script (T23 of PEN-219): inlined into page.html by page.ts, and type-checked
// with the DOM's types (tsconfig.page.json).
/** @typedef {import('./view.ts').FactoryView} FactoryView */
/** @typedef {import('./view.ts').CardView} CardView */
/** @typedef {import('./view.ts').Link} Link */
/** @typedef {import('./view.ts').Outcome} Outcome */
/** @typedef {{ at: string, since: string | null, said: string, complete?: boolean }} Sent */

const SAFE = /^(https:\/\/|claude:\/\/)/;
const NARROW = window.matchMedia('(max-width: 760px)');
/** @type {FactoryView} */
let view;
/** @type {Map<number, string>} */
const drafts = new Map();
/** @type {Map<number, string>} */
const notes = new Map();
// Replies sent from this page, by card: shown in place of the questions they answered until
// the board catches up (it refreshes each poll), so a sent form never looks like a reset.
/** @type {Map<number, Sent>} */
const sent = new Map();
// Answers picked on a plan's questions, per card: question → option. Kept across redraws.
/** @type {Map<number, Map<string, string>>} */
const picks = new Map();
// Which folded sections Ryan opened, so a redraw every few seconds keeps them open.
/** @type {Set<string>} */
const opened = new Set();

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag @param {string} [cls] @param {string | null} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
/** The one element `sel` finds under `root`: the page builds it, so it is there. */
/** @param {ParentNode} root @param {string} sel @returns {HTMLElement} */
function one(root, sel) {
  return /** @type {HTMLElement} */ (root.querySelector(sel));
}
/** A box's buttons and text fields, which a sent form turns off and back on. */
/** @param {ParentNode} box */
function fields(box) {
  return box.querySelectorAll(/** @type {'button'} */ ('button, textarea'));
}
/** @param {string | null | undefined} iso */
function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${Math.floor(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} d`;
}
/** @param {string} iso */
function hhmm(iso) {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
/** @param {string | null | undefined} iso @param {string} [prefix] */
function since(iso, prefix = '') {
  const s = el('span', 'since', iso ? prefix + ago(iso) : '');
  if (iso) {
    s.dataset.since = iso;
    s.dataset.prefix = prefix;
  }
  return s;
}
/** @param {Link} l */
function link(l) {
  if (!SAFE.test(l.href)) return null;
  const a = el('a', '', l.label);
  a.href = l.href;
  if (l.href.startsWith('https:')) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  return a;
}
/** @param {string} text */
function copyBox(text) {
  const box = el('span', 'cmd');
  box.append(el('code', '', text));
  const b = el('button', '', 'Copy');
  b.type = 'button';
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = 'Copied';
    } catch {
      b.textContent = 'Select and copy';
    }
  });
  box.append(b);
  return box;
}
// A folded section that stays open across redraws once Ryan opens it.
/** @param {string} key @param {string} cls @param {string | Node | (string | Node)[]} summary */
function disclosure(key, cls, summary) {
  const d = el('details', cls);
  const s = el('summary');
  s.append(...(Array.isArray(summary) ? summary : [summary]));
  d.append(s);
  d.open = opened.has(key);
  d.addEventListener('toggle', () => (d.open ? opened.add(key) : opened.delete(key)));
  return d;
}

// Theme: Light by default whatever the OS says; Dark; or System, which follows the OS.
const THEMES = [
  [
    'light',
    'Light',
    '<circle cx="8" cy="8" r="3"/><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6 13 13M3 13l1.4-1.4M11.6 4.4 13 3"/>',
  ],
  ['dark', 'Dark', '<path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z"/>'],
  [
    'system',
    'System',
    '<circle cx="8" cy="8" r="6"/><path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor"/>',
  ],
];
function theme() {
  const t = document.documentElement.getAttribute('data-theme');
  return t === 'dark' || t === 'system' ? t : 'light';
}
/** @param {string} t */
function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  try {
    localStorage.setItem('factory-theme', t);
  } catch {
    // Storage off: this page keeps it until it's reloaded.
  }
  for (const b of document.querySelectorAll(/** @type {'button'} */ ('.theme button')))
    b.setAttribute('aria-pressed', String(b.dataset.theme === t));
}
function themes() {
  const g = el('div', 'theme');
  g.setAttribute('role', 'group');
  g.setAttribute('aria-label', 'Theme');
  for (const [t, name, path] of /** @type {[string, string, string][]} */ (THEMES)) {
    const b = el('button');
    b.type = 'button';
    b.dataset.theme = t;
    b.title = name;
    b.setAttribute('aria-label', name);
    b.setAttribute('aria-pressed', String(theme() === t));
    // A fixed icon of the page's own, not data.
    b.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">${path}</svg>`;
    b.addEventListener('click', () => setTheme(t));
    g.append(b);
  }
  return g;
}

// Routing: #inbox, #pipeline, #inbox/issue-75; a notification's #issue-75 opens the card.
function route() {
  const h = location.hash.replace(/^#/, '');
  const m = /^(?:(inbox|pipeline)\/?)?(?:issue-(\d+))?$/.exec(h) || [];
  let mode = m[1];
  if (!mode) {
    try {
      mode = localStorage.getItem('factory-view') || 'inbox';
    } catch {
      mode = 'inbox';
    }
  }
  if (mode !== 'pipeline') mode = 'inbox';
  return { mode, issue: m[2] ? Number(m[2]) : null };
}
/** @param {string} mode @param {number | null} [issue] */
const href = (mode, issue) => `#${mode}${issue ? `/issue-${issue}` : ''}`;

/**
 * @param {{ issue: number, kind: string, [key: string]: unknown }} body @param {HTMLElement} box
 * @param {(said: string) => void} [onSent]
 */
async function act(body, box, onSent) {
  const note = one(box, '.said');
  for (const b of fields(box)) b.disabled = true;
  note.textContent = 'Sending…';
  try {
    const r = await fetch('/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    const said = r.ok ? j.done : `Failed: ${j.error || r.status}`;
    notes.set(body.issue, said);
    note.textContent = said;
    if (r.ok && onSent) {
      onSent(said);
      drafts.delete(body.issue);
      picks.delete(body.issue);
      render();
      return;
    }
    if (r.ok && body.kind === 'reply') {
      drafts.delete(body.issue);
      picks.delete(body.issue);
      for (const o of (box.closest('.todo') || box).querySelectorAll('.opt'))
        o.setAttribute('aria-pressed', 'false');
      const t = box.querySelector('textarea');
      if (t) t.value = '';
    }
  } catch (e) {
    note.textContent = `Failed: ${e}`;
  } finally {
    for (const b of fields(box)) b.disabled = !view.writable;
  }
}
/** @param {string} label @param {string} cls @param {(event: MouseEvent) => void} onClick */
function button(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (!view.writable) {
    b.disabled = true;
    b.title = view.readOnly || 'Read-only';
  }
  b.addEventListener('click', onClick);
  return b;
}

// Shared pieces: the step marker, the meta line, the detail.
/** @param {CardView} c @param {boolean} [mini] */
function steps(c, mini) {
  const row = el('div', mini ? 'steps mini' : 'steps');
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', `Step: ${view.stages[c.stage]}, ${c.step}`);
  view.stages.forEach((name, i) => {
    const s = el('div', i < c.stage ? 's past' : i === c.stage ? `s now t-${c.tone}` : 's');
    s.append(el('span', 'bar'), el('span', '', name));
    row.append(s);
  });
  return row;
}
// The card's facts in muted words: status, agent and model, size, slot, round.
/** @param {CardView} c */
function facts(c) {
  const out = [c.status];
  if (c.agent) out.push(`${c.agent} / ${c.model}`);
  if (c.priority) out.push(['', 'Urgent', 'High', 'Medium', 'Low'][c.priority] ?? '');
  if (c.slot) out.push(`slot ${c.slot}`);
  if (c.round) out.push(c.round);
  return out.filter(Boolean);
}
/** @param {CardView} c */
function pill(c) {
  return el(
    'span',
    `pill t-${c.tone}`,
    c.need ? c.need.label : c.paused ? 'Paused' : c.group === 'done' ? 'Done' : c.status,
  );
}
/** @param {CardView} c @param {Link} l */
function linkLabel(c, l) {
  if (l.label !== c.key) return l.label;
  return /linear\.app/.test(l.href) ? `${c.key} in Linear` : `${c.key} on GitHub`;
}

// The plan's questions: each its own block, its context once, its options as toggles.
/** @param {CardView} c @param {HTMLElement} box */
function questions(c, box) {
  const chosen = picks.get(c.number) || new Map();
  const ol = el('ol', 'qs');
  for (const p of c.points) {
    const li = el('li', 'q');
    li.append(el('div', 'qt', p.text));
    if (p.context) li.append(el('p', 'ctx', p.context));
    if (p.options.length) {
      const choices = el('div', 'choices');
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', p.text);
      for (const o of p.options) {
        const b = button('', 'opt', () => {
          const now = picks.get(c.number) || new Map();
          if (now.get(p.text) === o.value) now.delete(p.text);
          else now.set(p.text, o.value);
          picks.set(c.number, now);
          for (const x of choices.querySelectorAll(/** @type {'button'} */ ('.opt')))
            x.setAttribute('aria-pressed', String(now.get(p.text) === x.dataset.value));
          counted(c, box);
        });
        b.dataset.value = o.value;
        b.setAttribute('aria-pressed', String(chosen.get(p.text) === o.value));
        b.append(el('span', '', o.label));
        if (o.proposed) b.append(el('span', 'tag', 'proposed'));
        choices.append(b);
      }
      li.append(choices);
    } else li.append(el('p', 'ctx', 'Answer it in your reply below.'));
    ol.append(li);
  }
  return ol;
}
/** @param {CardView} c @param {HTMLElement} box */
function counted(c, box) {
  const n = box.querySelector('.count');
  if (!n) return;
  const asked = c.points.filter((p) => p.options.length).length;
  n.textContent = `${(picks.get(c.number) || new Map()).size} of ${asked} picked`;
}

// What this page sent for the card, while the board still shows what it answered. A new
// question (a different ask time), a finished card, or 15 minutes with nothing asked ends it.
/** @param {CardView} c */
function sentFor(c) {
  const was = sent.get(c.number);
  if (!was) return null;
  const stale = !c.need && Date.now() - Date.parse(was.at) > 15 * 60000;
  if (c.group === 'done' || (c.need && c.since !== was.since) || stale) {
    sent.delete(c.number);
    return null;
  }
  return was;
}
/** @param {CardView} c @param {Sent} was */
function sentNote(c, was) {
  const box = el('section', 'todo e-live sent');
  box.setAttribute('role', 'status');
  box.append(el('h3', 'eyebrow', 'Sent'));
  box.append(
    el(
      'p',
      'ask',
      was.complete
        ? `"Complete" posted on ${c.key} at ${hhmm(was.at)}`
        : `${was.said} on ${c.key} at ${hhmm(was.at)}`,
    ),
  );
  box.append(
    el(
      'p',
      'what',
      was.complete
        ? 'The planner confirms the plan, then implementation starts when a slot is free.'
        : /cleared/.test(was.said)
          ? 'The factory hands it on at its next poll, within a minute or two. Any reply or new question shows here.'
          : 'Blocked is still set, so nothing reads it until you unblock.',
    ),
  );
  const row = el('div', 'actions');
  row.append(
    button('Show the questions again', 'quiet', () => {
      sent.delete(c.number);
      render();
    }),
  );
  box.append(row);
  return box;
}
/** @param {CardView} c @param {string} mode */
function detail(c, mode) {
  const box = el('article', 'detail');
  box.id = `issue-${c.number}`;
  const head = el('div', 'dhead');
  const h = el('h2');
  const k = el('a', 'key', c.key);
  k.href = SAFE.test(c.url) ? c.url : '#';
  k.target = '_blank';
  k.rel = 'noopener noreferrer';
  h.append(k, document.createTextNode(c.title));
  const close = el('a', 'close', '×');
  close.href = href(mode, null);
  close.setAttribute('aria-label', 'Close');
  head.append(h, close);
  box.append(head);

  const meta = el('p', 'meta');
  meta.append(pill(c));
  if (c.since) meta.append(since(c.since, c.need ? 'waiting ' : 'for '));
  for (const f of facts(c)) meta.append(el('span', '', f));
  box.append(meta);

  const links = el('nav', 'links');
  links.setAttribute('aria-label', 'Links');
  for (const l of c.links) {
    const a = link({ ...l, label: linkLabel(c, l) });
    if (!a) continue;
    if (c.need?.kind === 'answer' && (l.label === 'Plan' || l.label === 'Design'))
      a.className = 'em';
    links.append(a);
  }
  if (links.childElementCount) box.append(links);
  box.append(steps(c, false));

  const was = sentFor(c);
  if (was) box.append(sentNote(c, was));
  else {
    // Ryan's turn: what's asked, the questions, the reply, one primary action.
    const todo = el('section', `todo e-${c.tone}`);
    todo.append(el('h3', 'eyebrow', c.need ? 'Your turn' : 'Where it is'));
    todo.append(el('p', 'ask', c.need ? c.need.brief : c.step));
    if (c.need?.what) todo.append(el('p', 'what', c.need.what));
    if (c.need?.command) todo.append(copyBox(c.need.command));
    if (c.chat) {
      // The planner's chat in the Claude app, when Remote Control gave it a link (A1286),
      // and the command that joins it from a terminal (A1281).
      const r = el('div', 'row chat');
      const open = c.chatUrl && link({ label: 'Open in Claude', href: c.chatUrl });
      r.append(
        el(
          'span',
          'note',
          open
            ? 'Chat with the planner in the Claude app or a terminal'
            : 'Chat with the planner in a terminal',
        ),
      );
      if (open) r.append(open);
      r.append(copyBox(c.chat));
      todo.append(r);
    } else if (c.chatUrl) {
      // The running agent session's chat in the Claude app (A1287).
      const r = el('div', 'row chat');
      r.append(el('span', 'note', 'Watch or steer the agent in the Claude app'));
      const a = link({ label: 'Open in Claude', href: c.chatUrl });
      if (a) r.append(a);
      todo.append(r);
    }
    if (c.heldBy.length)
      todo.append(
        el(
          'p',
          'what',
          `Held until ${c.heldBy.join(', ')} ${c.heldBy.length > 1 ? 'finish' : 'finishes'}: there's no Blocked to clear for that.`,
        ),
      );
    const actions = el('section', 'reply');
    if (c.points.length) todo.append(questions(c, actions));
    if (c.notes.length) {
      const d = disclosure(`notes-${c.number}`, 'notes', `Planner's notes (${c.notes.length})`);
      const ul = el('ul');
      for (const o of c.notes) ul.append(el('li', '', o));
      d.append(ul);
      todo.append(d);
    }
    if (c.group !== 'done') {
      const id = `reply-${c.number}`;
      const label = el(
        'label',
        '',
        c.points.length
          ? `Anything else? Posted with your answers on ${c.key}, as you`
          : `Reply on ${c.key}, posted as you`,
      );
      label.htmlFor = id;
      const text = el('textarea');
      text.id = id;
      text.rows = 3;
      text.value = drafts.get(c.number) || '';
      text.disabled = !view.writable;
      text.addEventListener('input', () => drafts.set(c.number, text.value));
      // The picked answers, each as the planner reads one (`On "<text>": <option>`), then
      // whatever Ryan wrote.
      const words = () => {
        const chosen = picks.get(c.number) || new Map();
        const lines = c.points
          .filter((p) => chosen.has(p.text))
          .map((p) => `On "${p.text}": ${chosen.get(p.text)}`);
        return [lines.join('\n'), text.value.trim() ? text.value : ''].filter(Boolean).join('\n\n');
      };
      /** @param {boolean} unblock */
      const send = (unblock) => {
        const body = words();
        if (!body) {
          one(actions, '.said').textContent = c.points.length
            ? 'Pick an answer or write a reply first.'
            : 'Write a reply first.';
          return;
        }
        act({ kind: 'reply', issue: c.number, text: body, unblock }, actions, (said) =>
          sent.set(c.number, { at: new Date().toISOString(), since: c.since, said }),
        );
      };
      const retry = c.group === 'queue' || c.stage <= 1 ? 'Unblock' : 'Retry';
      const complete = () =>
        button('Agree the plan (Complete)', 'secondary', () =>
          act({ kind: 'complete', issue: c.number }, actions, (said) =>
            sent.set(c.number, {
              at: new Date().toISOString(),
              since: c.since,
              said,
              complete: true,
            }),
          ),
        );
      // One primary for what the card needs; the rest are quieter.
      const row = el('div', 'actions');
      const others = el('span', 'others');
      if (c.need?.kind === 'answer') {
        if (c.points.some((p) => p.options.length)) row.append(el('span', 'count'));
        row.append(
          button(
            c.blocked
              ? c.points.length
                ? 'Send answers and continue'
                : 'Post and continue'
              : 'Send answers',
            'primary',
            () => send(true),
          ),
        );
        if (c.canComplete) row.append(complete());
        if (c.blocked)
          others.append(
            button('Post without unblocking', 'quiet', () => send(false)),
            button('Just unblock', 'quiet', () =>
              act({ kind: 'block', issue: c.number, on: false }, actions),
            ),
          );
      } else if (c.blocked) {
        row.append(button(`Post and ${retry.toLowerCase()}`, 'primary', () => send(true)));
        if (c.canComplete) row.append(complete());
        others.append(
          button(retry, 'quiet', () => act({ kind: 'block', issue: c.number, on: false }, actions)),
          button('Post only', 'quiet', () => send(false)),
        );
      } else {
        row.append(button('Post', '', () => send(false)));
        if (c.canComplete) row.append(complete());
        others.append(
          button('Block', 'quiet', () =>
            act({ kind: 'block', issue: c.number, on: true }, actions),
          ),
        );
      }
      if (others.childElementCount) row.append(others);
      actions.append(label, text, row);
      if (c.blocked && retry === 'Retry')
        actions.append(
          el('p', 'note', 'Retry clears Blocked: the run starts again on its branch.'),
        );
    }
    const said = el('p', 'note said', notes.get(c.number) || '');
    said.setAttribute('role', 'status');
    actions.append(said);
    todo.append(actions);
    counted(c, actions);
    box.append(todo);
  }

  // History, folded: the live run's log, then the runs and the run folder.
  if (c.log.length) {
    const d = disclosure(`log-${c.number}`, 'hist', `Agent log (last ${c.log.length} lines)`);
    d.append(el('pre', 'log', c.log.join('\n')));
    box.append(d);
  }
  if (c.runs.length || c.runFolder) {
    const d = disclosure(`runs-${c.number}`, 'hist runs', `Runs (${c.runs.length})`);
    for (const r of c.runs) {
      const p = el('p');
      p.append(
        el('span', 'at', hhmm(r.startedAt)),
        el('span', '', `${r.slot ? `Slot ${r.slot}: ` : ''}${r.summary}`),
      );
      d.append(p);
    }
    if (c.runFolder) {
      const r = el('div', 'row');
      r.append(el('span', 'note', 'Run folder'), copyBox(c.runFolder));
      d.append(r);
    }
    box.append(d);
  }
  return box;
}

/** @param {FactoryView} v @param {string} mode */
function header(v, mode) {
  const top = el('header', 'top');
  top.append(el('span', 'name', 'Penmoss Factory'));
  const nav = el('nav', 'switch');
  nav.setAttribute('aria-label', 'View');
  /** @param {string} m @param {string} label @param {number} [count] */
  const tab = (m, label, count) => {
    const a = el('a', '', label);
    a.href = href(m, route().issue);
    if (m === mode) a.setAttribute('aria-current', 'page');
    if (count) a.append(el('span', 'badge', String(count)));
    return a;
  };
  nav.append(tab('inbox', 'Inbox', v.needs.length), tab('pipeline', 'Pipeline'));

  // One pill for the factory's health; the details fold behind it.
  const h = v.health;
  const warn = h.fresh && h.state === 'running' && h.problems.length;
  const said = !h.fresh
    ? h.headline
    : h.state === 'paused'
      ? h.headline
      : warn
        ? `${h.headline} · ${h.problems.length === 1 ? h.problems[0]?.label : `${h.problems.length} problems`}`
        : `${h.headline} · ${h.slots.busy} of ${h.slots.total} slots busy`;
  const hp = disclosure('health', 'hp', []);
  const status = /** @type {HTMLElement} */ (hp.firstChild);
  status.className = `health h-${warn ? 'warn' : h.state}`;
  status.title = 'Factory details';
  const words = el('span', '', said);
  words.setAttribute('role', 'status');
  status.append(el('span', 'dot'), words);
  const pop = el('div', 'pop');
  const dl = el('dl', 'facts');
  /** @param {string} term @param {(string | Node)[]} value */
  const fact = (term, ...value) => {
    const dd = el('dd');
    dd.append(...value);
    dl.append(el('dt', '', term), dd);
  };
  fact('Daemon', h.pid ? `pid ${h.pid}` : h.headline);
  if (h.commit) fact('Commit', `${h.commit.sha.slice(0, 7)} ${h.commit.subject}`);
  if (h.updatedAt)
    fact(
      'Last poll',
      since(h.updatedAt),
      document.createTextNode(` ago (every ${h.pollSeconds} s)`),
    );
  fact('Slots', `${h.slots.busy} of ${h.slots.total} busy`);
  if (h.doctor) fact('Doctor', h.doctor);
  pop.append(dl);
  hp.append(pop);
  top.append(nav, hp, themes());

  const out = [top];
  if (!h.fresh || h.state === 'paused') {
    const a = el('div', h.fresh ? 'alert soft' : 'alert');
    a.setAttribute('role', 'alert');
    a.append(el('strong', '', h.headline), el('span', '', h.detail));
    if (h.fix) a.append(copyBox(h.fix));
    out.push(a);
  }
  for (const p of h.problems) {
    const a = el('div', 'alert soft');
    a.append(el('span', '', p.text));
    if (p.fix) a.append(copyBox(p.fix));
    out.push(a);
  }
  if (!v.writable) {
    const a = el('div', 'alert info');
    a.append(
      el('span', '', `Read-only: ${v.readOnly}. Buttons stay off until the UI can write as you.`),
    );
    out.push(a);
  }
  return out;
}

/** @param {CardView} c @param {string} mode @param {boolean} selected */
function item(c, mode, selected) {
  const a = el('a', `item e-${c.tone}`);
  a.href = href(mode, c.number);
  if (selected) a.setAttribute('aria-current', 'true');
  const head = el('div', 'head');
  head.append(el('span', 'key', c.key), el('span', 'title', c.title));
  const line = el('div', 'line');
  const brief = c.need ? c.need.brief : c.step;
  const b = el('span', 'brief', brief);
  b.title = brief;
  line.append(b);
  if (c.since) {
    const t = since(c.since);
    t.classList.add('age');
    line.append(t);
  }
  a.append(head, line);
  return a;
}

// The team's Linear board, from any card's link (linear.app/<workspace>/issue/<KEY>-<n>/…).
/** @param {FactoryView} v */
function boardUrl(v) {
  for (const c of [...v.needs, ...v.cards]) {
    const m = /^https:\/\/linear\.app\/([\w-]+)\/issue\/([A-Z][A-Z0-9]*)-\d+/.exec(c.url ?? '');
    if (m) return `https://linear.app/${m[1]}/team/${m[2]}/active`;
  }
  return null;
}

// A link to a card the factory isn't handling now: Done long ago, or never its card.
/** @param {FactoryView} v @param {string} mode */
function missing(v, mode) {
  const n = route().issue;
  const p = el(
    'p',
    'empty',
    n === null
      ? v.needs.length
        ? 'Pick a card on the left to answer it.'
        : 'Nothing needs you. To start work, set an issue to Todo in Linear: the factory picks it up within a minute, and anything it asks you shows up here. '
      : `Card ${n} isn't one the factory is handling now: it may be Done, or was never claimed. `,
  );
  const board = n === null && !v.needs.length ? boardUrl(v) : null;
  if (board) {
    const a = el('a', '', 'Open the board in Linear');
    a.href = board;
    a.target = '_blank';
    a.rel = 'noopener';
    p.append(a);
  }
  if (n !== null) {
    const a = el(
      'a',
      '',
      `All cards (${v.needs.length} need${v.needs.length === 1 ? 's' : ''} you)`,
    );
    a.href = href(mode, null);
    p.append(a);
  }
  return p;
}
// The In Progress or In Review cards the factory never claimed: counted, folded.
/** @param {FactoryView} v @param {string} key */
function outside(v, key) {
  const d = disclosure(key, 'more', `Not in the factory (${v.outside.length})`);
  d.append(
    el(
      'p',
      '',
      `${v.outside.length} In Progress or In Review card${v.outside.length === 1 ? " isn't" : "s aren't"} the factory's (never claimed): ${v.outside.join(', ')}.`,
    ),
  );
  return d;
}
/** @param {HTMLElement} list @param {string} name @param {number} n */
function section(list, name, n) {
  const h = el('h2', '', name);
  h.append(el('span', 'n', String(n)));
  list.append(h);
}
/** @param {FactoryView} v @param {CardView | null} sel */
function inbox(v, sel) {
  const asked = route().issue !== null;
  const wrap = el('div', sel || asked ? 'inbox has-sel' : 'inbox');
  const list = el('nav', 'list');
  list.setAttribute('aria-label', 'Cards');
  section(list, 'Needs you', v.needs.length);
  if (!v.needs.length) list.append(el('p', 'quiet', 'Nothing needs you.'));
  for (const c of v.needs) list.append(item(c, 'inbox', sel?.number === c.number));
  const working = v.cards.filter((c) => c.group === 'working');
  if (working.length) {
    section(list, 'Working', working.length);
    for (const c of working) list.append(item(c, 'inbox', sel?.number === c.number));
  }
  const queue = v.cards.filter((c) => c.group === 'queue');
  if (queue.length)
    list.append(
      el(
        'p',
        'quiet',
        `Up next: ${queue.map((c) => `${c.key}${c.heldBy.length ? ' (held)' : c.paused ? ' (paused)' : ''}`).join(', ')}.`,
      ),
    );
  if (v.outside.length) list.append(outside(v, 'outside-inbox'));
  const pane = el('section', 'pane');
  pane.setAttribute('aria-label', 'Card detail');
  pane.append(sel ? detail(sel, 'inbox') : missing(v, 'inbox'));
  wrap.append(list, pane);
  return [wrap];
}

// Consecutive lines for one card fold by what happened: "Blocked ×4, 08:12–10:08".
/** @param {readonly Outcome[]} outcomes */
function grouped(outcomes) {
  /** @type {(Outcome & { n: number, first: string })[]} */
  const rows = [];
  /** @type {Outcome[]} */
  let run = [];
  const flush = () => {
    const byWhat = new Map();
    for (const o of run) {
      const k = `${o.what}|${o.detail.replace(/\d+/g, '#')}`;
      const g = byWhat.get(k);
      if (g) {
        g.n += 1;
        g.first = o.at;
      } else {
        const row = { ...o, n: 1, first: o.at };
        byWhat.set(k, row);
        rows.push(row);
      }
    }
    run = [];
  };
  for (const o of outcomes) {
    if (run[0] && run[0].issue !== o.issue) flush();
    run.push(o);
  }
  flush();
  return rows;
}
// The timeline's runs are placed in pixels, so after the lanes are laid out, and again when
// they change width (PEN-99). Every run shows its full key: inside its chip when the chip
// holds it, else beside the chip drawn at its true length (6px at least), on its left at
// the lane's right edge. A run whose chip or key would overlap an earlier one on its slot,
// or come within 4px of a key outside a chip, takes a further row, and the lane grows to
// hold its rows.
const MIN_RUN = 6;
const GAP = 4;
const ROW = 24;
const placing = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    // A re-render drops the old timeline; its last resize (to nothing) lets it go.
    if (!target.isConnected) {
      placing.unobserve(target);
      continue;
    }
    placeRuns(target.closest('.tl'));
  }
});
/** @param {HTMLElement | null | undefined} tl */
function placeRuns(tl) {
  if (!tl?.isConnected) return;
  const from = Number(tl.dataset.from);
  const span = Number(tl.dataset.to) - from;
  for (const lane of tl.querySelectorAll(/** @type {'div'} */ ('.lane'))) {
    const width = lane.clientWidth;
    if (!width) continue;
    const runs = [...lane.querySelectorAll(/** @type {'a'} */ ('a.barx'))];
    // Measure every key first, unconstrained, then place: one layout, not one per run.
    for (const a of runs) a.classList.add('beside');
    const keyWidths = runs.map((a) => one(a, '.k').getBoundingClientRect().width);
    /** @type {[number, number][][]} */
    const rows = [];
    runs.forEach((a, i) => {
      const start = Number(a.dataset.start);
      const w = Math.min(
        width,
        Math.max(MIN_RUN, ((Number(a.dataset.end) - start) / span) * width),
      );
      const x = Math.min(((start - from) / span) * width, width - w);
      const kw = keyWidths[i] ?? 0;
      // Padding and border take 12px of a chip with its key inside.
      const inside = kw <= w - 12;
      const left = !inside && x + w + GAP + kw > width;
      a.classList.toggle('beside', !inside);
      a.classList.toggle('left', left);
      // What the run takes, with 4px kept clear beyond a key outside its chip.
      const lo = left ? x - 2 * GAP - kw : x;
      const hi = inside || left ? x + w : x + w + 2 * GAP + kw;
      let row = rows.findIndex((taken) => taken.every(([a0, a1]) => lo >= a1 || hi <= a0));
      if (row < 0) row = rows.push([]) - 1;
      rows[row]?.push([lo, hi]);
      a.style.left = `${x.toFixed(1)}px`;
      a.style.width = `${w.toFixed(1)}px`;
      a.style.top = `${3 + row * ROW}px`;
    });
    lane.style.height = `${26 + Math.max(0, rows.length - 1) * ROW}px`;
  }
}
/** @param {FactoryView} v */
function today(v) {
  const sec = el('section', 'today');
  sec.setAttribute('aria-label', 'Activity');
  const head = el('div', 'row');
  head.append(el('h2', '', 'Activity, last 12 hours'));
  const t = v.totals;
  head.append(
    el(
      'span',
      'note',
      `${t.started} started · ${t.inReview} reached review${t.merged ? ` · ${t.merged} merged` : ''} · ${t.blocked} stopped`,
    ),
  );
  sec.append(head);
  const from = Date.parse(v.timeline.from);
  const to = Date.parse(v.timeline.to);
  /** @param {string} iso */
  const pct = (iso) => `${(((Date.parse(iso) - from) / (to - from)) * 100).toFixed(2)}%`;
  const tl = el('div', 'tl');
  const inner = el('div', 'inner');
  const ticksRow = el('div', 'lane-row');
  const ticks = el('div', 'ticks');
  const first = new Date(from);
  first.setMinutes(0, 0, 0);
  for (let h = first.getTime() + 3600000; h < to; h += 3600000 * 2) {
    const s = el('span', '', hhmm(new Date(h).toISOString()));
    s.style.left = pct(new Date(h).toISOString());
    ticks.append(s);
  }
  ticksRow.append(el('span', 'lname'), ticks);
  inner.append(ticksRow);
  for (const lane of v.timeline.lanes) {
    const row = el('div', 'lane-row');
    const l = el('div', 'lane');
    for (const b of lane.bars) {
      const a = el('a', `barx t-${b.tone}`);
      a.append(el('span', 'k', b.key));
      a.href = href('pipeline', b.issue);
      // Placed by placeRuns once the lane has a width.
      a.dataset.start = String(Math.max(from, Date.parse(b.start)));
      a.dataset.end = String(Date.parse(b.end));
      a.title = `${b.key} ${hhmm(b.start)}–${hhmm(b.end)}: ${b.label}`;
      a.setAttribute('aria-label', a.title);
      l.append(a);
    }
    row.append(el('span', 'lname', `Slot ${lane.slot}`), l);
    inner.append(row);
  }
  tl.dataset.from = String(from);
  tl.dataset.to = String(to);
  // The tick row is as wide as the lanes, and its height never changes as they grow.
  placing.observe(ticks);
  tl.append(inner);
  sec.append(tl);
  const out = el('div', 'out');
  for (const o of grouped(v.outcomes)) {
    const p = el('p');
    const when = o.n > 1 ? `${hhmm(o.first)}–${hhmm(o.at)}` : hhmm(o.at);
    const k = el('a', '', o.key);
    k.href = href('pipeline', o.issue);
    const ev = el('span', 'ev');
    ev.append(el('strong', '', o.what));
    if (o.n > 1) ev.append(el('span', 'x', `×${o.n}`));
    if (o.detail) ev.append(el('span', 'd', o.detail));
    p.append(el('span', 'at', when), k, ev);
    out.append(p);
  }
  if (!v.outcomes.length) out.append(el('p', 'note', 'Nothing yet.'));
  sec.append(out);
  return sec;
}

function legend() {
  const p = el('p', 'legend');
  for (const [tone, name] of [
    ['live', 'Factory working'],
    ['you', 'Your turn'],
    ['stop', 'Stopped'],
    ['card', 'Won’t start'],
    ['idle', 'Queued or paused'],
    ['done', 'Done'],
  ]) {
    const s = el('span', `e-${tone}`);
    s.append(el('span', 'dot'), document.createTextNode(name ?? ''));
    p.append(s);
  }
  return p;
}
/** @param {FactoryView} v @param {CardView | null} sel */
function pipeline(v, sel) {
  const wrap = el('div', sel || route().issue !== null ? 'pipe has-sel' : 'pipe');
  const board = el('section', 'board');
  const grid = el('div', 'grid');
  // Each row is a link to the card's detail; the step columns are drawn, not a data table.
  board.setAttribute('aria-label', 'Pipeline');
  board.append(legend());
  const counts = v.stages.map((_, i) => v.cards.filter((c) => c.stage === i).length);
  grid.append(el('div', 'hd', 'Card'));
  v.stages.forEach((s, i) => grid.append(el('div', 'hd', counts[i] ? `${s} ${counts[i]}` : s)));
  const groups = [
    ['needs', 'Needs you'],
    ['working', 'Working'],
    ['queue', 'Queue'],
    ['done', 'Done recently'],
  ];
  for (const [g, name] of groups) {
    const cards = v.cards.filter((c) => c.group === g);
    if (!cards.length) continue;
    grid.append(el('div', 'grp', `${name} · ${cards.length}`));
    for (const c of cards) {
      const row = el('a', 'prow');
      row.href = href('pipeline', c.number);
      if (sel?.number === c.number) row.setAttribute('aria-current', 'true');
      const lbl = el('div', 'lbl');
      const k = el('span', 'k');
      k.append(el('span', 'key', c.key), document.createTextNode(c.title));
      k.title = `${c.key} ${c.title}`;
      const sub = [...facts(c)];
      if (c.pr) sub.push(`PR #${c.pr.split('/').at(-1)}`);
      lbl.append(k, el('span', 'sub', sub.join(' · ')));
      const phone = el('div', 'phone');
      phone.append(steps(c, true), el('span', '', c.need ? c.need.brief : c.step));
      lbl.append(phone);
      row.append(lbl);
      v.stages.forEach((_, i) => {
        const cell = el('div', 'cell');
        if (i < c.stage) cell.append(el('span', 'past'));
        else if (i === c.stage) {
          const m = el('div', `mark t-${c.tone}`);
          m.title = c.need ? `${c.need.brief}. ${c.need.what}` : c.step;
          m.append(
            el('b', '', c.need ? c.need.label : c.paused ? 'Paused' : ''),
            el('span', '', c.step),
          );
          if (!m.firstChild?.textContent) m.firstChild?.remove();
          cell.append(m);
        }
        row.append(cell);
      });
      grid.append(row);
    }
  }
  if (!v.cards.length) grid.append(el('div', 'grp', 'No cards'));
  board.append(grid);
  if (v.outside.length) board.append(outside(v, 'outside-pipeline'));
  wrap.append(board);
  if (sel || route().issue !== null) {
    const side = el('aside', 'side');
    side.setAttribute('aria-label', 'Card detail');
    side.append(sel ? detail(sel, 'pipeline') : missing(v, 'pipeline'));
    wrap.append(side);
  }
  return [wrap, today(v)];
}

function render() {
  const v = view;
  if (!v) return;
  // Keep a reply being typed: skip a redraw while a text box has focus.
  if (document.activeElement?.tagName === 'TEXTAREA') {
    pendingRender = true;
    return;
  }
  const r = route();
  try {
    localStorage.setItem('factory-view', r.mode);
  } catch {
    // Storage off: the view just isn't remembered.
  }
  let issue = r.issue;
  if (issue === null && r.mode === 'inbox' && !NARROW.matches) issue = v.needs[0]?.number ?? null;
  const sel = v.cards.find((c) => c.number === issue) || null;
  document.body.classList.toggle('stale', !v.health.fresh);
  document.title = v.needs.length ? `(${v.needs.length}) Penmoss Factory` : 'Penmoss Factory';
  // A new view every few seconds redraws the page: keep where Ryan had scrolled the page and
  // each box in it, and jump to a card only when the address names a new one.
  const kept = scrolls();
  one(document, '#top').replaceChildren(...header(v, r.mode));
  const app = one(document, '#app');
  app.replaceChildren(...(r.mode === 'pipeline' ? pipeline(v, sel) : inbox(v, sel)));
  // Grow the lanes before the scrolls come back, or a page scrolled to its end jumps.
  placeRuns(app.querySelector(/** @type {'div'} */ ('.tl')));
  restoreScrolls(kept);
  if (r.issue !== null && NARROW.matches && scrolledTo !== r.issue)
    document.getElementById(`issue-${r.issue}`)?.scrollIntoView();
  scrolledTo = r.issue;
}
/** @type {number | null} */
let scrolledTo = null;
// Where an element sits under #app, as child indexes: the redraw builds the same shape.
/** @param {Element} el */
function placeOf(el) {
  const path = [];
  for (let n = /** @type {Element | null} */ (el); n && n.id !== 'app'; n = n.parentElement)
    path.unshift(
      `${n.tagName}:${Array.prototype.indexOf.call(n.parentElement?.children ?? [], n)}`,
    );
  return path.join('/');
}
function scrolls() {
  const boxes = [];
  for (const el of document.querySelectorAll('#app *'))
    if (el.scrollTop || el.scrollLeft)
      boxes.push({ place: placeOf(el), top: el.scrollTop, left: el.scrollLeft });
  return { x: window.scrollX, y: window.scrollY, boxes };
}
/** @param {ReturnType<typeof scrolls>} kept */
function restoreScrolls(kept) {
  if (kept.boxes.length) {
    const byPlace = new Map(kept.boxes.map((b) => [b.place, b]));
    for (const el of document.querySelectorAll('#app *')) {
      const b = byPlace.get(placeOf(el));
      if (b) {
        el.scrollTop = b.top;
        el.scrollLeft = b.left;
      }
    }
  }
  window.scrollTo(kept.x, kept.y);
}
let pendingRender = false;
document.addEventListener('focusout', () =>
  setTimeout(() => {
    if (pendingRender && document.activeElement?.tagName !== 'TEXTAREA') {
      pendingRender = false;
      render();
    }
  }, 0),
);
// The health details close on a click elsewhere, as a menu does.
document.addEventListener('click', (e) => {
  const hp = document.querySelector(/** @type {'details'} */ ('.hp'));
  if (hp?.open && !hp.contains(/** @type {Node | null} */ (e.target))) {
    hp.open = false;
    opened.delete('health');
  }
});
window.addEventListener('hashchange', () => {
  scrolledTo = null;
  render();
});
const events = new EventSource('/events');
/** @param {MessageEvent} m */
events.onmessage = (m) => {
  one(document, '#problem').textContent = '';
  view = JSON.parse(m.data);
  render();
};
events.addEventListener('problem', (m) => {
  one(document, '#problem').textContent = JSON.parse(/** @type {MessageEvent} */ (m).data);
});
events.onerror = () => {
  one(document, '#problem').textContent =
    'Lost the Factory UI; reconnecting… (task factory:ui:open)';
};
setInterval(() => {
  for (const t of document.querySelectorAll(/** @type {'span'} */ ('[data-since]')))
    t.textContent = (t.dataset.prefix || '') + ago(t.dataset.since);
}, 1000);
