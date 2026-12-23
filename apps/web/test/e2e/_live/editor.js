// Pass 2: the editor with real keys, block by block. Prints the Markdown after each case.
await state.open('Nothing Here');
await body(page).click();
const APPLE = process.platform === 'darwin';
const MOD = APPLE ? 'Meta' : 'Control';
const json = () => page.evaluate(() => document.querySelector('.ProseMirror').editor.getJSON());
const set = async (md) => {
  await page.evaluate((doc) => {
    const { editor } = document.querySelector('.ProseMirror');
    editor.commands.setContent(doc);
    editor.view.focus();
  }, toDoc(md));
  await page.waitForTimeout(80);
};
// The caret at `find` (its end, or its start), as a click there would.
const caret = async (find, where = 'end') => {
  const ok = await page.evaluate(
    ({ find, where }) => {
      const { editor } = document.querySelector('.ProseMirror');
      let at = null;
      editor.state.doc.descendants((n, pos) => {
        if (at === null && n.isText && n.text.includes(find))
          at = pos + n.text.indexOf(find) + (where === 'end' ? find.length : 0);
      });
      if (at === null) return false;
      editor.commands.setTextSelection(at);
      editor.view.focus();
      return true;
    },
    { find, where },
  );
  if (!ok) print('NO CARET', find);
};
const pick = (a, b) =>
  page.evaluate(
    ({ a, b }) => {
      const { editor } = document.querySelector('.ProseMirror');
      let from = null,
        to = null;
      editor.state.doc.descendants((n, pos) => {
        if (!n.isText) return;
        if (from === null && n.text.includes(a)) from = pos + n.text.indexOf(a);
        if (n.text.includes(b)) to = pos + n.text.indexOf(b) + b.length;
      });
      editor.commands.setTextSelection({ from, to });
      editor.view.focus();
    },
    { a, b },
  );
const keys = async (...list) => {
  for (const k of list) {
    if (k.startsWith('"')) await page.keyboard.type(k.slice(1), { delay: 5 });
    else await page.keyboard.press(k.replace('Mod', MOD));
    await page.waitForTimeout(25);
  }
};
const at = () =>
  page.evaluate(() => {
    const { editor } = document.querySelector('.ProseMirror');
    const { $from, empty, from, to } = editor.state.selection;
    const path = [];
    for (let d = 1; d <= $from.depth; d += 1) path.push($from.node(d).type.name);
    return `${path.join('>') || editor.state.selection.constructor.name}@${$from.parentOffset}${empty ? '' : ` ${from}–${to}`}${document.activeElement?.closest('.ProseMirror') ? '' : ' focus:' + (document.activeElement?.className || document.activeElement?.tagName)}`;
  });
const say = async (name) => {
  const doc = await json();
  const md = toMarkdown(doc).replaceAll('\n', '⏎');
  print(`CASE ${name} => ${md} || ${await at()}`);
};
const run = async (name, md, fn, { undo = true, snap = false } = {}) => {
  await state.step(name, async () => {
    await set(md);
    const before = toMarkdown(await json());
    await fn();
    await page.waitForTimeout(60);
    await say(name);
    if (snap) await state.snap('e-' + name.replace(/\W+/g, '-').slice(0, 40));
    for (const e of errors.splice(0)) print(`   CONSOLE in ${name}:`, e.slice(0, 300));
    if (undo) {
      await keys('Escape');
      await page.evaluate(() => document.querySelector('.ProseMirror').editor.view.focus());
      let last = toMarkdown(await json());
      for (let i = 0; i < 12 && last !== before; i += 1) {
        await keys('Mod+z');
        const now = toMarkdown(await json());
        if (now === last && i > 2) break;
        last = now;
      }
      if (last !== before)
        print(`   UNDO of ${name} leaves ${last.replaceAll('\n', '⏎').slice(0, 200)}`);
    }
  });
};

// --- typing what becomes a block or a mark
const RULES = [
  '# a',
  '## a',
  '###### a',
  '- a',
  '* a',
  '+ a',
  '1. a',
  '3. a',
  '1) a',
  '[] a',
  '[ ] a',
  '[x] a',
  '- [ ] a',
  '- [x] a',
  '> a',
  '> [!tip] a',
  '> [!tip]- a',
  '```',
  '```js ',
  '~~~',
  '---',
  '***',
  '___',
  '$$',
  '**a** b',
  '__a__ b',
  '*a* b',
  '_a_ b',
  '~~a~~ b',
  '==a== b',
  '`a` b',
  '$a$ b',
  'a^b',
  '[a](https://x.com) b',
  '<https://x.com> b',
  'https://x.com b',
  'www.x.com b',
  'a@b.co b',
  '%%a%% b',
  '^[a] b',
  '[^1] b',
  '| a | b |',
  '-> a',
  '(c) a',
  '-- a',
  '... a',
  '"a" b',
  ':smile: b',
  '#tag b',
  '#1 b',
  'a#b c',
  '2 * 3 * 4',
  'snake_case_name b',
  '5 < 6 > 4',
  '&amp; b',
  '\\*a\\* b',
  '1986. A year',
  '- - a',
  '> - a',
  '- > a',
];
for (const r of RULES) {
  await run(`type "${r}"`, '', () => keys('"' + r));
}
for (const r of ['# a', '- a', '**a** b', '---', '```', '> a', '`a` b']) {
  await run(`type "${r}" in a list item`, '- x\n- ', async () => {
    await caret('x');
    await keys('Enter', '"' + r);
  });
  await run(`type "${r}" in a cell`, '| h | k |\n| --- | --- |\n| c | d |', async () => {
    await caret('d');
    await keys('Tab', '"' + r);
  });
}

// --- Enter, Backspace, Delete, arrows at the edges of each block
const BLOCKS = {
  paragraph: 'before\n\nword here\n\nafter',
  heading: 'before\n\n## word here\n\nafter',
  bullet: 'before\n\n- word here\n- two\n\nafter',
  nested: 'before\n\n- one\n  - word here\n- two\n\nafter',
  ordered: 'before\n\n3. word here\n4. two\n\nafter',
  task: 'before\n\n- [x] word here\n- [ ] two\n\nafter',
  quote: 'before\n\n> word here\n\nafter',
  callout: 'before\n\n> [!note] Title\n> word here\n\nafter',
  toggle: 'before\n\n> [!note]- Title\n> word here\n\nafter',
  code: 'before\n\n```js\nword here\n```\n\nafter',
  table: 'before\n\n| word here | k |\n| --- | --- |\n| c | d |\n\nafter',
  cell: 'before\n\n| h | k |\n| --- | --- |\n| c | word here |\n\nafter',
};
for (const [name, md] of Object.entries(BLOCKS)) {
  await run(
    `${name}: Enter at the end`,
    md,
    async () => (await caret('word here'), await keys('Enter', '"n')),
  );
  await run(
    `${name}: Enter twice at the end`,
    md,
    async () => (await caret('word here'), await keys('Enter', 'Enter', '"n')),
  );
  await run(
    `${name}: Enter in the middle`,
    md,
    async () => (await caret('word'), await keys('Enter', '"n')),
  );
  await run(
    `${name}: Enter at the start`,
    md,
    async () => (await caret('word here', 'start'), await keys('Enter', '"n')),
  );
  await run(
    `${name}: Shift+Enter`,
    md,
    async () => (await caret('word'), await keys('Shift+Enter', '"n')),
  );
  await run(
    `${name}: Backspace at the start`,
    md,
    async () => (await caret('word here', 'start'), await keys('Backspace', '"n')),
  );
  await run(
    `${name}: Backspace twice at the start`,
    md,
    async () => (await caret('word here', 'start'), await keys('Backspace', 'Backspace', '"n')),
  );
  await run(
    `${name}: Delete at the end`,
    md,
    async () => (await caret('word here'), await keys('Delete', '"n')),
  );
  await run(
    `${name}: Delete at the end of before`,
    md,
    async () => (await caret('before'), await keys('Delete', '"n')),
  );
  await run(
    `${name}: Backspace at the start of after`,
    md,
    async () => (await caret('after', 'start'), await keys('Backspace', '"n')),
  );
  await run(
    `${name}: down from before`,
    md,
    async () => (await caret('before'), await keys('ArrowDown', '"n')),
  );
  await run(
    `${name}: up from after`,
    md,
    async () => (await caret('after'), await keys('ArrowUp', '"n')),
  );
  await run(
    `${name}: right from before`,
    md,
    async () => (await caret('before'), await keys('ArrowRight', '"n')),
  );
  await run(`${name}: Tab`, md, async () => (await caret('word'), await keys('Tab', '"n')));
  await run(
    `${name}: Shift+Tab`,
    md,
    async () => (await caret('word'), await keys('Shift+Tab', '"n')),
  );
  await run(
    `${name}: select its word and type`,
    md,
    async () => (await pick('word', 'word'), await keys('"n')),
  );
  await run(
    `${name}: from before to after, type`,
    md,
    async () => (await pick('fore', 'aft'), await keys('"n')),
  );
  await run(
    `${name}: from before into it, Backspace`,
    md,
    async () => (await pick('fore', 'word'), await keys('Backspace', '"n')),
  );
  await run(
    `${name}: from it to after, Backspace`,
    md,
    async () => (await pick('here', 'aft'), await keys('Backspace', '"n')),
  );
  await run(
    `${name}: select all and type`,
    md,
    async () => (await caret('word'), await keys('Mod+a', '"n')),
  );
  await run(
    `${name}: select all twice, Backspace`,
    md,
    async () => (await caret('word'), await keys('Mod+a', 'Mod+a', 'Backspace', '"n')),
  );
  await run(
    `${name}: cut and paste it back`,
    md,
    async () => (await pick('word', 'here'), await keys('Mod+x', 'Mod+v')),
  );
  await run(
    `${name}: copy and paste after`,
    md,
    async () => (
      await pick('word', 'here'),
      await keys('Mod+c'),
      await caret('after'),
      await keys('Mod+v')
    ),
  );
  await run(
    `${name}: across, copy and paste after`,
    md,
    async () => (
      await pick('fore', 'here'),
      await keys('Mod+c'),
      await caret('after'),
      await keys('Mod+v')
    ),
  );
  for (const [k, c] of [
    ['bold', 'Mod+b'],
    ['heading', 'Mod+Alt+2'],
    ['bullets', 'Mod+Shift+8'],
    ['numbers', 'Mod+Shift+7'],
    ['tasks', 'Mod+Shift+9'],
    ['quote', 'Mod+Shift+b'],
    ['up', 'Alt+Shift+ArrowUp'],
    ['down', 'Alt+Shift+ArrowDown'],
  ])
    await run(
      `${name}: ${k} on its word`,
      md,
      async () => (await pick('word', 'word'), await keys(c)),
    );
}

// --- the last block in a note: can you write after it?
const LAST = {
  code: '```js\nword\n```',
  table: '| word | k |\n| --- | --- |\n| c | last |',
  callout: '> [!note] Title\n> word',
  quote: '> word',
  divider: 'word\n\n---',
  math: 'word\n\n$$\nx^2\n$$',
  embed: 'word\n\n![[Dune]]',
  diagram: 'word\n\n```mermaid\ngraph LR\n  A --> B\n```',
  list: '- word',
};
for (const [name, md] of Object.entries(LAST)) {
  await run(
    `last ${name}: End then Down`,
    md,
    async () => (
      await caret(name === 'table' ? 'last' : 'word'),
      await keys('ArrowDown', 'ArrowDown', 'ArrowDown', '"n')
    ),
  );
  await run(`last ${name}: click under it`, md, async () => {
    const b = await page.evaluate(() => {
      const r = document.querySelector('.ProseMirror').lastElementChild.getBoundingClientRect();
      return { x: r.left + 60, y: r.bottom + 60 };
    });
    await page.mouse.click(b.x, b.y);
    await keys('"n');
  });
  const first = md.split('\n\n').reverse().join('\n\n');
  await run(`first ${name}: Up, Enter`, first, async () => {
    await page.evaluate(() =>
      document.querySelector('.ProseMirror').editor.commands.focus('start'),
    );
    await keys('ArrowUp', 'Enter', '"n');
  });
}

// --- pasting
const paste = (html, text) =>
  page.evaluate(
    ({ html, text }) => {
      const d = new DataTransfer();
      if (html) d.setData('text/html', html);
      if (text) d.setData('text/plain', text);
      document
        .querySelector('.ProseMirror')
        .dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }),
        );
    },
    { html, text },
  );
const PASTES = {
  'a web page': [
    '<meta charset=utf-8><h2>Title</h2><p>Some <b>bold</b> and <a href="https://x.com/a?b=1&c=2">a link</a>.</p><ul><li>One<ul><li>Two</li></ul></li><li><p>Three</p><p>Four</p></li></ul><hr><blockquote><p>Said</p></blockquote><pre><code class="language-js">let a = 1;\nlet b;</code></pre>',
    'Title',
  ],
  'Google Docs': [
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:700;">Bold</span><span style="font-weight:400;"> plain </span><span style="font-style:italic">it</span></p><br><ul><li dir="ltr" aria-level="1"><p dir="ltr"><span>One</span></p></li><ul><li dir="ltr" aria-level="2"><p><span>Two</span></p></li></ul></ul></b>',
    'Bold plain it',
  ],
  Sheets: [
    '<google-sheets-html-origin><table><colgroup><col width="100"></colgroup><tbody><tr><td>Name</td><td>Qty</td></tr><tr><td>A | B</td><td style="text-align:right">2</td></tr><tr><td></td><td>3</td></tr></tbody></table>',
    'Name\tQty\nA | B\t2\n\t3',
  ],
  'tabs only': [null, 'Name\tQty\nBeans\t2'],
  Word: [
    '<p class=MsoListParagraphCxSpFirst style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span>&nbsp;&nbsp;</span></span>First</p><p class=MsoListParagraphCxSpLast style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span>&nbsp;&nbsp;</span></span>Second</p><p class=MsoNormal><b>Bold<o:p></o:p></b></p>',
    '· First\n· Second\nBold',
  ],
  'VS Code': [
    '<meta charset="utf-8"><div style="font-family: Menlo, monospace;white-space: pre;"><div><span style="color:#00f">const</span><span> a = 1;</span></div><div><span>  b();</span></div></div>',
    'const a = 1;\n  b();',
  ],
  Markdown: [null, '# Title\n\nText **bold**\n\n- a\n- b\n\n| a | b |\n| - | - |\n| 1 | 2 |'],
  'plain lines': [null, 'one\ntwo\n\nthree'],
  'CRLF lines': [null, 'one\r\ntwo\r\n\r\nthree'],
  'a web address': [null, 'https://example.com/a_b_c?x=1&y=2'],
  'a picture address': ['<img src="https://example.com/a.png" alt="A pic">', ''],
  'GitHub tasks': [
    '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked> Done</li><li class="task-list-item"><input type="checkbox"> Not</li></ul>',
    '- [x] Done\n- [ ] Not',
  ],
  'a script': [
    '<p onclick="alert(1)">Hi<script>alert(1)</script><a href="javascript:alert(1)">x</a></p>',
    'Hi',
  ],
  'line breaks': ['<div>one<br>two<br><br>three</div>', 'one\ntwo\n\nthree'],
  nothing: ['<p></p>', ''],
  'emoji and right-to-left': [null, 'שלום 👩‍👩‍👧 مرحبا'],
};
const INTO = {
  'an empty note': ['', null],
  'mid-text': ['start end', 'start '],
  'a list item': ['- item\n- next', 'item'],
  'a cell': ['| h | k |\n| --- | --- |\n| c | d |', 'd'],
  code: ['```js\nlet x;\n```', 'let x;'],
  'a heading': ['## head', 'head'],
  'a quote': ['> said', 'said'],
};
for (const [what, [html, text]] of Object.entries(PASTES))
  for (const [where, [md, find]] of Object.entries(INTO))
    await run(
      `paste ${what} into ${where}`,
      md,
      async () => {
        if (find) await caret(find);
        await paste(html, text);
        await page.waitForTimeout(120);
      },
      { snap: where === 'an empty note' },
    );
await run(
  'paste an address over words',
  'see this page now',
  async () => (await pick('this', 'page'), await paste(null, 'https://x.com/p')),
);
await run(
  'paste an address over an address',
  '[https://a.com](https://a.com)',
  async () => (await pick('https', 'com'), await paste(null, 'https://x.com/p')),
);
await run(
  'paste plain (Mod+Shift+V)',
  'a b',
  async () => (
    await pick('b', 'b'),
    await keys('Mod+c'),
    await caret('a'),
    await keys('Mod+Shift+v')
  ),
);
await state.sheet('paste', 4, 480);
print('EDITOR DONE');
