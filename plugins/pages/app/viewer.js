// Pages' viewer (PEN-297): the page itself, in a page frame of its own that runs its files.
// A change to the page's files shows 400 ms after the edits stop.
const penmoss = window.penmoss;
const RELOAD_MS = 400;

let shown = null;

async function show() {
  const { url } = await penmoss.call('frames.page');
  const frame = document.createElement('iframe');
  frame.sandbox = 'allow-scripts';
  frame.title = penmoss.context.item?.title ?? 'Page';
  frame.src = url;
  document.body.append(frame);
  shown?.remove();
  shown = frame;
}

let timer = 0;
penmoss.on('item.update', () => {
  clearTimeout(timer);
  timer = setTimeout(() => void show(), RELOAD_MS);
});

await show();
document.body.dataset.ready = 'yes';
