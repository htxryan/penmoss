/**
 * A note's Token Count (feedback of 6 Nov 2026; a plugin since PEN-392): about how many tokens a
 * language model reads for the note's text, counted with gpt-tokenizer's o200k_base encoding
 * (GPT-4o's). Other models' tokenizers differ by a little, so it is an estimate, not any one
 * agent's exact cost.
 */
import { pluralise } from '@penmoss/core/words';

type Count = (text: string) => number;

let loading: Promise<Count> | null = null;

/** The counter, loaded once. */
function counter(): Promise<Count> {
  loading ??= import('gpt-tokenizer/encoding/o200k_base').then(
    ({ countTokens }) =>
      // Text that spells a special token (`<|endoftext|>`) is counted as text, not refused.
      (text: string) =>
        countTokens(text, { disallowedSpecial: new Set() }),
  );
  return loading;
}

/** How many tokens `text` is. */
export const tokensIn = async (text: string): Promise<number> => (await counter())(text);

const number = new Intl.NumberFormat('en');

/** `1,204 tokens`, `1 token`. */
export const tokensLabel = (count: number) =>
  `${number.format(count)} ${pluralise(count, 'token')}`;
