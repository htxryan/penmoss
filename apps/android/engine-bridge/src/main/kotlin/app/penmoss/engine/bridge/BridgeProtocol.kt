package app.penmoss.engine.bridge


/**
 * The app's side of the editor bridge (T32, A282; T33, A300); the page's side is
 * `apps/android/editor/src/protocol.ts`, and `apps/android/contract/bridge-v1.json`
 * holds an example of every message for both test suites. One JSON string per
 * message on the `penmossNative` WebMessageListener. Updates are base64 Yjs
 * bytes: Kotlin stores and forwards them, never decodes them. The app and the
 * page ship in one APK, so version 1 grows by adding messages.
 */
const val BRIDGE_VERSION = 1

/**
 * The bridge's one entry (T13 of PEN-219): its limits and patterns, and each direction's codec
 * (ToEditorCodec.kt, FromEditorCodec.kt). The messages are ToEditor.kt's and FromEditor.kt's.
 */
object BridgeProtocol {
    internal val BASE64 = Regex("^[A-Za-z0-9+/]*={0,2}$")
    internal val NOTE_ID = Regex("^[A-Za-z0-9_-]{1,80}$")

    /** A command's id, as `keys.<id>` and the registry name one (T40 P9; `@penmoss/editor/keys`). */
    val COMMAND_ID = Regex("^[A-Za-z][A-Za-z0-9-]*(\\.[A-Za-z0-9-]+)*$")

    /** A tracked control's id (PEN-175), the catalogue's shape for a click: `area.thing`, lower case, 2 to 5 parts. */
    val CLICK_ID = Regex("^[a-z][a-z0-9-]*(\\.[a-z0-9-]+){1,4}$")

    /** The names of a `usage` message (PEN-177): core's NOTE_NAMES. */
    val USAGE_NAMES = setOf("open", "typing", "blocks", "cursor", "select")

    /** A request's tag (T40 P9): the app's own short id. */
    val REQUEST_ID = Regex("^[A-Za-z0-9_-]{1,64}$")

    /** A calendar day (`2026-10-21`), as the page's day cells and `createPeriodic` use it (T40 P5). */
    val DAY_PATTERN = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    /** A resolved period: a day, or an ISO week (`2026-W43`), opaque to the app (T40 P5). */
    val PERIOD_PATTERN = Regex("^(\\d{4}-\\d{2}-\\d{2}|\\d{4}-W\\d{2})$")

    /** Longer than any heading a link names (T40 P7, LK3); the server keeps titles to 300 too. */
    const val MAX_HEADING_CHARS = 300

    /** The notes a page may report as the open note's links (T40 P7, A473). */
    const val MAX_REPORTED_LINKS = 1000

    /** The footnotes a page may report in `noteInfo`, and the most of each one's text (PEN-362). */
    const val MAX_REPORTED_FOOTNOTES = 1000
    const val MAX_FOOTNOTE_TEXT = 500

    /** The longest footnote label markdown reads (GFM's 999 characters). */
    const val MAX_FOOTNOTE_LABEL = 999

    /**
     * The most of another note the app hands the page in one `noteContent` (T40 P7, A470): its
     * stored updates as base64, about 3 MB of Yjs. Past it the page is told `tooLarge`, so a huge
     * note never fills the page's memory for an embed or a heading list.
     */
    const val MAX_CONTENT_CHARS = 4 * 1024 * 1024

    /** Longer than any tag Ryan types (A361); the page normalises a tag with the shared rules (T38). */
    const val MAX_TAG_CHARS = app.penmoss.engine.notes.Tags.MAX_CHARS

    /** The longest description a note keeps (core's `DESCRIPTION_MAX_CHARS`, PEN-161). */
    const val MAX_DESCRIPTION_CHARS = 600

    /** A note's, folder's or notebook's AI Description setting (PEN-161). */
    val AI_SETTINGS = setOf("inherit", "on", "off")

    /** What a note may hold for a picture the app keeps (A304): `attachments/<sha256>.<ext>`. */
    val ATTACHMENT_PATH = Regex("^attachments/([0-9a-f]{64})\\.(png|jpg|gif|webp|avif)$")

    fun encode(message: ToEditor): String = encodeToEditor(message)

    fun encode(message: FromEditor): String = encodeFromEditor(message)

    fun decodeFromEditor(raw: String): FromEditor? = decodeFromEditorMessage(raw)

    fun decodeToEditor(raw: String): ToEditor? = decodeToEditorMessage(raw)
}
