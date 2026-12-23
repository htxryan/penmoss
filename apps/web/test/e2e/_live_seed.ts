// Temporary seed for the manual testing guide's recordings (not committed): one notebook with
// something for every work item in the stack.
import type { Seed } from './fixtures';

export const BOOKS = {
  filters: { and: ['file.inFolder("Reading")', 'file.ext == "md"'] },
  formulas: {},
  properties: {},
  summaries: {},
  views: [
    { id: 'v1', type: 'table', name: 'Table', order: ['file.name', 'status', 'author', 'rating'] },
    {
      id: 'v2',
      type: 'kanban',
      name: 'Board',
      order: ['file.name', 'author'],
      groupBy: { property: 'status', direction: 'ASC' as const },
    },
    { id: 'v3', type: 'cards', name: 'Cards', order: ['file.name', 'author', 'status'] },
    {
      id: 'v4',
      type: 'list',
      name: 'Reading List',
      order: ['file.name', 'author'],
      sort: [{ property: 'file.name', direction: 'ASC' as const }],
      settings: { markers: 'number' },
    },
    {
      id: 'v5',
      type: 'map',
      name: 'Places',
      order: ['file.name'],
      settings: { coordinates: 'note.place' },
    },
  ],
};

const LONG = Array.from(
  { length: 6 },
  (_, i) =>
    `## Chapter ${i + 1}\n\nThe seed catalogue arrived on day ${i + 1}. Seed trays, seed potatoes and a seed drill.\n\n- Bed ${i + 1}\n  - Carrots\n  - Beans\n- Path ${i + 1}\n`,
).join('\n');

export const SEED: Seed = {
  name: 'Personal',
  folders: [
    'Reading',
    'Work',
    'Projects',
    'Projects/Garden',
    'Templates',
    'Journal',
    'Empty Folder',
    'Deep',
    'Deep/Deeper',
    'Deep/Deeper/Deepest',
    'Deep/Deeper/Deepest/The folder with the very long name nobody shortened',
  ],
  schema: {
    status: {
      type: 'select',
      options: [
        { value: 'To Read', colour: 'slate' },
        { value: 'Reading', colour: 'ochre' },
        { value: 'Finished', colour: 'moss' },
      ],
    },
  },
  notes: [
    {
      title: 'Every Block',
      markdown: [
        '# Heading One',
        '',
        'A paragraph with **bold**, *italic*, ~~struck~~, `inline code`, ==highlighted==, a [web link](https://example.com), [[Dune]] and [[Nowhere Yet]]. #garden/beds #work',
        '',
        '## Heading Two',
        '',
        '### Heading Three',
        '',
        '#### Heading Four',
        '',
        '##### Heading Five',
        '',
        '###### Heading Six',
        '',
        '> A quote.',
        '>',
        '> Its second paragraph.',
        '',
        '> [!note] A Note',
        '> Said in a callout.',
        '',
        '> [!warning] Careful',
        '> The path is icy.',
        '',
        '> [!tip]- Folded Tip',
        '> Hidden until opened.',
        '',
        '- One',
        '  - One and a half',
        '    - Deeper',
        '- Two',
        '',
        '1. First',
        '2. Second',
        '   1. Inner',
        '',
        '- [ ] To do',
        '- [x] Done',
        '  - [ ] Under it',
        '',
        '```ts',
        'export const answer = 42;',
        '// a very long line that goes on and on past the edge of the column so it has to scroll sideways or wrap somewhere sensible',
        '```',
        '',
        '| Left | Centre | Right |',
        '| :--- | :---: | ---: |',
        '| a | b | 1 |',
        '| a longer cell with several words in it | c | 1200 |',
        '',
        '---',
        '',
        'Inline $e^{i\\pi} + 1 = 0$ and a block:',
        '',
        '$$',
        '\\int_0^1 x^2 dx',
        '$$',
        '',
        '```mermaid',
        'graph LR',
        '  A[Seed] --> B[Sprout]',
        '```',
        '',
        '![[Dune]]',
        '',
        '![[Nowhere Yet]]',
        '',
        'A footnote.[^a]',
        '',
        '[^a]: Its words.',
        '',
      ].join('\n'),
    },
    {
      title:
        'A very long title that somebody pasted from the top of a web page and never shortened because it did not seem to matter at the time',
      markdown: 'Short.',
    },
    {
      title:
        'Supercalifragilisticexpialidocious_and_a_file_name_without_any_breaks_2026-12-23_final_FINAL_v2.docx',
      markdown: 'Short.',
    },
    { title: 'ملاحظات الحديقة', markdown: 'زرعت الطماطم اليوم. #حديقة\n\n- أولاً\n- ثانياً' },
    { title: '庭のノート', markdown: '今日はトマトを植えた。' },
    { title: '🌱 Seedlings', markdown: 'Emoji first.' },
    { title: 'AT&T <b>Notes</b> "quoted" \\ / : * ?', markdown: 'Odd characters.' },
    { title: '', markdown: 'A note with no title.' },
    { title: 'Nothing Here', markdown: '' },
    { title: 'Books', folder: 'Reading', kind: 'base', base: BOOKS },
    {
      title: 'Dune',
      folder: 'Reading',
      markdown: 'A desert planet. #book\n\nSee [[Shelf Notes]].',
      properties: { status: 'Reading', author: 'Frank Herbert', rating: 5, place: '51.5, -0.12' },
    },
    {
      title: 'Piranesi',
      folder: 'Reading',
      markdown: 'A house of endless halls. #book',
      properties: { status: 'Finished', author: 'Susanna Clarke', rating: 4, place: '48.85, 2.35' },
    },
    {
      title: 'Middlemarch',
      folder: 'Reading',
      markdown: 'A provincial life. #book',
      properties: { status: 'To Read', author: 'George Eliot', rating: 3, place: '52.63, -1.13' },
    },
    {
      title: 'The Overstory',
      folder: 'Reading',
      markdown: 'Trees. #book',
      properties: {
        status: 'To Read',
        author: 'Richard Powers',
        rating: 4,
        place: '45.52, -122.68',
      },
    },
    {
      title: 'Shelf Notes',
      markdown:
        "Books I keep coming back to.\n\n![[Books.base]]\n\n```base\nfilters: 'file.hasLink(this.file)'\nviews:\n  - type: table\n    name: Linked\n```\n",
    },
    {
      title: 'Sprint Plan',
      folder: 'Work',
      markdown:
        '# Launch\n\n- [ ] Ship relay links\n- [x] Update docs\n\n## Mobile\n\n1. ☐ ★ Verify Android\n2. ☑ Test the emulator\n',
    },
    { title: 'Errands', markdown: '# Saturday\n\n- [ ] Buy coffee\n- [ ] Post the parcel\n' },
    {
      title: 'Garden Plan',
      folder: 'Projects/Garden',
      markdown:
        '## Spring Planting\n\nRaised beds by the fence.[^1] See [[Seed Order]] and [[Greenhouse Ideas]].\n\n%%Remember to ask about the shed.%%\n\nCompost ^[from the council] goes in first.\n\n## Watering\n\nEvery other day.\n\n[^1]: The south fence gets the most sun.\n',
      properties: { aliases: ['Veg Patch', 'Allotment'] },
    },
    {
      title: 'Seed Order',
      folder: 'Projects/Garden',
      markdown:
        '## Spring\n\nOrder the seeds before March for the Garden Plan.\n\n- [ ] review the beds\n- [x] buy compost\n',
    },
    { title: 'Long Read', markdown: `# Long Read\n\n${LONG}` },
    {
      title: 'Stock Table',
      markdown:
        '| Item | Qty | Price |\n| --- | --- | --- |\n| Beans | 3 | 2 |\n| Carrots | 9 | 1 |\n| Apples | 5 | 4 |\n<!-- TBLFM: $4=$2*$3 -->\n',
    },
    {
      title: 'Outline',
      markdown: '- Alpha\n- Beta\n  - Beta child\n  - Beta second\n- Gamma\n  - Gamma child\n',
    },
    {
      title: 'Diagram',
      markdown: '```mermaid\ngraph LR\n  Seed --> Sprout --> Harvest\n```\n',
    },
    {
      title: 'Meeting',
      folder: 'Templates',
      markdown:
        '# {{title}}\n\nDate: {{date:YYYY-MM-DD}} ({{weekday}})\n\n## Notes\n\n- \n\n#meeting',
    },
    {
      title: 'Garden Dashboard',
      folder: 'Projects/Garden',
      kind: 'app.penmoss.pages/page',
      item: {
        ext: 'page',
        files: {
          'index.html':
            '<h1>Harvest</h1><p><a href="#end">Jump to the End</a></p><p><button id="fs" onclick="document.documentElement.requestFullscreen()">Full Screen</button></p><div style="height:2400px;background:linear-gradient(#cfe8cf,#fff)"></div><h2 id="end">The End</h2>',
        },
      },
    },
  ],
};
