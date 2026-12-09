/**
 * A block drawn in a frame no one sees, on a page (PEN-296 T5): the web app's, the Mac's and
 * Android's editor page all draw an agent's blocks with this. The frame is off-screen, out of the
 * tab order and hidden from assistive technology, and goes once it answers.
 */
import { renderBlockFrame } from './start';

export async function renderBlockInPage(
  doc: Document,
  options: Parameters<typeof renderBlockFrame>[0],
): Promise<Uint8Array | null> {
  const rendered = await renderBlockFrame(options);
  if (!rendered.url) {
    rendered.dispose();
    return null;
  }
  const frame = doc.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('tabindex', '-1');
  frame.dataset['testid'] = 'block-render-frame';
  frame.dataset['plugin'] = options.plugin.id;
  // Drawn at a desktop size, where no one sees it: some editors lay out before they draw.
  frame.style.cssText =
    'position:fixed;left:-20000px;top:0;width:1280px;height:800px;border:0;visibility:hidden;pointer-events:none';
  frame.src = rendered.url;
  doc.body.append(frame);
  try {
    return await rendered.picture;
  } finally {
    frame.remove();
    rendered.dispose();
  }
}
