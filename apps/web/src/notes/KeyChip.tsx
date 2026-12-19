/**
 * A note's key, such as PEN-12, as a chip (auto-incrementing keys), while the Note Keys plugin is
 * on in the notebook in scope (PEN-389). The key stays in the note either way.
 */
import { useFeatureOn } from '../plugins/features';

export function KeyChip({ text }: { readonly text: string }) {
  const on = useFeatureOn('noteKeys');
  return on ? <span className="pm-key-chip">{text}</span> : null;
}
