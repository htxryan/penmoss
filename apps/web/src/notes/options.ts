/**
 * Select's and Multi-select's options on the web (PEN-267, B6): their colours' hex and names,
 * from the notebook badges' palette, and what Edit Options…'s draft saves.
 */
import {
  cleanOptionValue,
  type PropertyOption,
  type PropertyOptionColour,
} from '@penmoss/core/properties';
import { BADGE_PRESETS } from '../sources/badge';

/** An option colour's hex, from the notebook badges' palette (slate for one it doesn't know). */
export function optionHex(colour: PropertyOptionColour | undefined): string {
  return (
    BADGE_PRESETS.find((preset) => preset.id === colour)?.hex ??
    BADGE_PRESETS.find((preset) => preset.id === 'slate')!.hex
  );
}

/** A colour's name, as the palette says it (Moss, Teal …). */
export function optionColourName(colour: PropertyOptionColour): string {
  return BADGE_PRESETS.find((preset) => preset.id === colour)?.label ?? colour;
}

/** What Save hands over: the options in order, renames (old → new) and the options deleted. */
export interface OptionsEdit {
  readonly options: readonly PropertyOption[];
  readonly renames: Readonly<Record<string, string>>;
  readonly deleted: ReadonlySet<string>;
}

/** A row of Edit Options…'s draft. */
export interface DraftOption {
  readonly value: string;
  /** The option's text when the dialog opened; null for one added here. */
  readonly original: string | null;
  readonly colour: PropertyOptionColour;
}

/** The edit Save makes of the draft: blank rows left out, renames and deletes worked out. */
export function optionsEdit(
  before: readonly PropertyOption[],
  rows: readonly DraftOption[],
): OptionsEdit {
  const options: PropertyOption[] = [];
  const renames: Record<string, string> = {};
  for (const row of rows) {
    const value = cleanOptionValue(row.value);
    if (value === null) continue;
    options.push({ value, colour: row.colour });
    if (row.original !== null && row.original !== value) renames[row.original] = value;
  }
  const kept = new Set(rows.filter((row) => row.original !== null).map((row) => row.original!));
  const deleted = new Set(before.map((option) => option.value).filter((value) => !kept.has(value)));
  // A blank row is a delete, not a rename to nothing.
  for (const row of rows) {
    if (row.original !== null && cleanOptionValue(row.value) === null) deleted.add(row.original);
  }
  return { options, renames, deleted };
}
