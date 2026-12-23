/** Where the caret goes: a place, `kept` for where it was when the note last showed, or the start. */
export type BodyCaret = number | 'kept' | null;

/**
 * One-shot focus requests for a note opening in the editor (T20, PEN-363): newly created notes
 * focus their title field; notes opened from the palette, switcher or template (`{{cursor}}`)
 * focus their body at an optional caret offset.
 */
export class NoteFocus {
  private titleOf: string | null = null;
  private bodyOf: string | null = null;
  private bodyAt: BodyCaret = null;

  /** Asks the newly created note's title field to take focus once it opens. */
  requestTitleFocus(id: string): void {
    this.titleOf = id;
  }

  /**
   * Asks the note's body to take focus once it opens (the palette and switcher, T20), at `at`
   * when given (a template's `{{cursor}}`, PEN-363; a tab gone back to), else at its start.
   */
  requestBodyFocus(id: string, at: BodyCaret = null): void {
    this.bodyOf = id;
    this.bodyAt = at;
  }

  /** Whether the note's body should take focus when it opens (asked once). */
  takeBodyFocus(id: string): boolean {
    if (this.bodyOf !== id) return false;
    this.bodyOf = null;
    return true;
  }

  /** Where the body's caret goes as it takes focus (asked once, after `takeBodyFocus`). */
  takeBodyCaret(): BodyCaret {
    const at = this.bodyAt;
    this.bodyAt = null;
    return at;
  }

  /** Whether the note was just created here, so its title field should take focus (asked once). */
  takeTitleFocus(id: string): boolean {
    if (this.titleOf !== id) return false;
    this.titleOf = null;
    return true;
  }
}
