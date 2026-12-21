package app.penmoss.engine.bridge

/**
 * The app's side of the editor bridge (T32, A282; T33, A300; PEN-414); the declarative schema
 * lives in `apps/android/editor/src/bridge-schema/` and generates both the Kotlin data models
 * and codecs alongside the TypeScript runtime parser. `apps/android/contract/bridge-v1.json`
 * holds an example of every message for both test suites.
 */
const val BRIDGE_VERSION = 1

/**
 * The bridge's one entry (T13 of PEN-219): its limits and patterns, and each direction's codec.
 */
object BridgeProtocol {
    internal val BASE64 = BridgePatterns.BASE64
    internal val NOTE_ID = BridgePatterns.NOTE_ID
    val COMMAND_ID = BridgePatterns.COMMAND_ID
    val CLICK_ID = BridgePatterns.CLICK_ID
    val USAGE_NAMES = BridgePatterns.USAGE_NAMES
    val REQUEST_ID = BridgePatterns.REQUEST_ID
    val DAY_PATTERN = BridgePatterns.DAY_PATTERN
    val PERIOD_PATTERN = BridgePatterns.PERIOD_PATTERN

    const val MAX_HEADING_CHARS = BridgePatterns.MAX_HEADING_CHARS
    const val MAX_REPORTED_LINKS = BridgePatterns.MAX_REPORTED_LINKS
    const val MAX_REPORTED_FOOTNOTES = BridgePatterns.MAX_REPORTED_FOOTNOTES
    const val MAX_FOOTNOTE_TEXT = BridgePatterns.MAX_FOOTNOTE_TEXT
    const val MAX_FOOTNOTE_LABEL = BridgePatterns.MAX_FOOTNOTE_LABEL
    const val MAX_CONTENT_CHARS = BridgePatterns.MAX_CONTENT_CHARS
    const val MAX_TAG_CHARS = EditorPageCore.MAX_TAG_CHARS
    const val MAX_DESCRIPTION_CHARS = BridgePatterns.MAX_DESCRIPTION_CHARS

    val AI_SETTINGS = BridgePatterns.AI_SETTINGS
    val ATTACHMENT_PATH = BridgePatterns.ATTACHMENT_PATH

    fun encode(message: ToEditor): String = encodeToEditor(message)

    fun encode(message: FromEditor): String = encodeFromEditor(message)

    fun decodeFromEditor(raw: String): FromEditor? = decodeFromEditorMessage(raw)

    fun decodeToEditor(raw: String): ToEditor? = decodeToEditorMessage(raw)
}
