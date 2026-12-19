/**
 * Token Count's service (PEN-392): answers the note fact `tokens` from the note's text. It reaches
 * nothing else.
 */
import { penmoss } from './penmoss';
import { tokensIn, tokensLabel } from './tokens';

penmoss.handle('field:tokens', async (data) => {
  const { text } = data as { readonly text: string };
  return { text: tokensLabel(await tokensIn(text)) };
});
