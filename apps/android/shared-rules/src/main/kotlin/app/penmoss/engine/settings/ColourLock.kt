package app.penmoss.engine.settings

/**
 * Glyphs that come in their own colours (A1588), as core's `isColourLocked`
 * (`packages/core/src/colour-lock.ts`): an emoji drawn as emoji is a picture with its own colours,
 * so a symbol's colour would not show on it. Settings offers no colour for one and says so,
 * keeps the colour it had, and the symbol is drawn without it.
 *
 * A glyph is colour-locked when it holds a character Unicode draws as emoji by default
 * (`Emoji_Presentation`) not followed by the text selector (U+FE0E), or the emoji selector
 * (U+FE0F) after its first character. The ranges are core's, from the JavaScript engine's
 * Unicode, generated as `ColourLockCore.kt`; `contract/colour-lock-v1.json` holds what core says
 * of every Character, and `ColourLockTest` checks it.
 */
object ColourLock {
    private const val TEXT_SELECTOR = 0xFE0E
    private const val EMOJI_SELECTOR = 0xFE0F

    /** `Emoji_Presentation`, as inclusive ranges in order: first, last, first, last, … */
    internal val EMOJI_PRESENTATION: IntArray = ColourLockCore.EMOJI_PRESENTATION

    /** Whether [point] is drawn as emoji by default. */
    fun isEmojiPresentation(point: Int): Boolean {
        var low = 0
        var high = EMOJI_PRESENTATION.size / 2 - 1
        while (low <= high) {
            val mid = (low + high) ushr 1
            when {
                point < EMOJI_PRESENTATION[mid * 2] -> high = mid - 1
                point > EMOJI_PRESENTATION[mid * 2 + 1] -> low = mid + 1
                else -> return true
            }
        }
        return false
    }

    /** Whether [glyph] comes in its own colours, so a colour chosen for it would not show. */
    fun isLocked(glyph: String): Boolean {
        val points = glyph.codePoints().toArray()
        return points.indices.any { at ->
            val point = points[at]
            if (point == EMOJI_SELECTOR) at > 0
            else isEmojiPresentation(point) && points.getOrNull(at + 1) != TEXT_SELECTOR
        }
    }

    /** What Settings says in place of the colour, for a glyph that is colour-locked. */
    const val NOTE = ColourLockCore.NOTE
}
