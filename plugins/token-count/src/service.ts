/**
 * Token Count's service (PEN-392): answers the note fact `tokens` from the note's text. It reaches
 * nothing else.
 */
import { fieldRequest, penmossService, type PenmossService } from '@penmoss/core/plugin-api';
import { tokensIn, tokensLabel } from './tokens';

export function registerService(penmoss: PenmossService): void {
  penmoss.handle(fieldRequest('tokens'), async (data) => {
    const { text } = data as { readonly text: string };
    return { text: tokensLabel(await tokensIn(text)) };
  });
}

if (typeof globalThis !== 'undefined' && 'penmoss' in globalThis) {
  registerService(penmossService());
}
