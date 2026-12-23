package app.penmoss.engine.api

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** JSON as the Penmoss API speaks it: unknown fields are ignored, so the engine can add some. */
val PenmossJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = false
}

/** The element's text when it is a JSON string; null for anything else, or for no element. */
val JsonElement?.stringOrNull: String? get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

/** A string field, or null when it is missing or not a string. */
fun JsonObject.string(key: String): String? = this[key].stringOrNull

/** One row of `changes`: a note whose index row changed after the client's clock. */
@Serializable
data class ChangedNote(
    val id: String,
    val clock: Long = 0,
    val title: String = "",
    val excerpt: String = "",
    val updatedAt: Long = 0,
    val deleted: Boolean = false,
    val purged: Boolean = false,
    /** The NoteDoc's index seq for this row: later rows have higher ones (T40 P3a, A431). */
    val seq: Long = 0,
    /** A daily or weekly note's kind and period (T40 P5): regular notes carry neither. */
    val kind: String? = null,
    val period: String? = null,
    /** The notes this one links to or embeds, distinct and sorted (T40 P7, A473). */
    val links: List<String> = emptyList(),
    /** The titles of its links that hold no note, as written (A2007). */
    val unresolved: List<String> = emptyList(),
    /** The note's tags, frontmatter and inline, sorted (T40 P6, FD3, TG1); none for a note in Trash. */
    val tags: List<String> = emptyList(),
    /** Its properties' values by name, in the note's order (B5); none for a note in Trash. */
    val properties: JsonObject = JsonObject(emptyMap()),
    /** Reserved auto-incrementing note key (e.g. `PEN-342`), when set. */
    val key: String? = null,
)

@Serializable
data class ChangesPage(val clock: Long, val hasMore: Boolean = false, val notes: List<ChangedNote> = emptyList())

/**
 * One note of a `batch` request. Kotlin never computes a state vector: it sends back
 * the one the engine last returned (an opaque cursor, A280), or none for the whole note.
 * `update` is the list of this device's unconfirmed edits, applied in order.
 */
@Serializable
data class BatchEntry(
    val id: String,
    val stateVector: String? = null,
    val update: List<String>? = null,
    val epoch: String? = null,
    /**
     * Ask for the note's plain text (T40 P6, FD4): the engine sends it only when it differs from
     * the copy whose SHA-256 is [textHash]. Never on a metered background pass (A328).
     */
    val text: Boolean? = null,
    val textHash: String? = null,
    /**
     * The folder to file the note in on its first upload (T43, fix c): a folder id, or JSON null
     * for the top level; absent (null here) when the phone has filed it or is not asking. The
     * engine files it only while its registry does not have the note, falling back within the
     * notebook (A764) when the folder is gone, and answers [BatchNoteReply.filed].
     */
    val folderId: kotlinx.serialization.json.JsonElement? = null,
)

@Serializable
data class BatchRequest(val notes: List<BatchEntry>)

@Serializable
data class BatchNoteReply(
    val id: String,
    val epoch: String? = null,
    val update: String = "",
    val stateVector: String? = null,
    val error: String? = null,
    val deferred: Boolean = false,
    /** How many of the uploaded updates the note now holds, in order (A289); null when none were sent. */
    val applied: Int? = null,
    /** The note's plain text, when asked and changed (T40 P6, FD4), capped at 256 KB. */
    val text: String? = null,
    /** Its headings, one per line, sent with [text] (the index's headings column). */
    val headings: String? = null,
    /** The SHA-256 of the engine's text and headings: alone, it says the phone's copy is current. */
    val textHash: String? = null,
    /** Filed by this upload (T43, fix c): where; null when not (filed already). */
    val filed: BatchFiled? = null,
)

/** Where `batch` filed a note on its first upload (T43, fix c): null is the top level. */
@Serializable
data class BatchFiled(val folderId: String? = null)

@Serializable
data class BatchReply(val notes: List<BatchNoteReply>)

/** `tree` (A281): the folder tree and where each note is filed, as plain JSON. */
@Serializable
data class SyncTree(
    val hash: String,
    val unchanged: Boolean = false,
    val rootSortMode: String = "manual",
    val folders: List<TreeFolder> = emptyList(),
    val notes: List<TreeNote> = emptyList(),
    /** Where the user's captures go, as the web and Mac apps remember it (T34, A336). */
    val capture: CaptureSetting? = null,
    /**
     * The user's settings the phone shows and changes (T40 P1, A410), as the engine reads them:
     * each one set and readable by key (`theme.mode`, `timeZone`…), and the custom themes,
     * validated, under `theme.custom.<id>`.
     */
    val settings: JsonObject = JsonObject(emptyMap()),
    /**
     * A git notebook's device map (A1014): every `device/<key>` setting in its WorkspaceDoc, as
     * the Mac writes them. The device's settings when this is the Journal notebook and there is no
     * account. Never from another notebook.
     */
    val device: JsonObject? = null,
    /**
     * What each tag means (PEN-68, A1364): the notebook's `tagDescriptions`, tag → text, as the
     * Tags screen shows them (A1677). Null from a page older than that: what Room has stands.
     */
    val tagDescriptions: JsonObject? = null,
    /**
     * Each property name's type and options (PEN-267, B6): the notebook's `propertySchema`, name
     * → `{ type, options? }`, as the Metadata sheet's Select and Multi-select show them. Null from a
     * page older than that: what Room has stands.
     */
    val propertySchema: JsonObject? = null,
)

/** A git notebook's device map after a read or a change (A1014). */
@Serializable
data class DeviceSettingsReply(val device: JsonObject = JsonObject(emptyMap()), val changed: Boolean = false)

/**
 * `putSettings` (T40 P1, A410): the settings to change (a null value removes one, which
 * brings back its default) and what the phone last saw of each, its base. One changed elsewhere
 * since is refused (`setting_changed`, naming it in [ApiException.keys]).
 */
@Serializable
data class SettingsChange(val set: JsonObject, val base: JsonObject)

/** The settings as the engine has them after a change, as `tree` would send them. */
@Serializable
data class SettingsReply(val settings: JsonObject = JsonObject(emptyMap()), val changed: Boolean = false)

/** Where captures go, and the time zone a capture made now is read in (T34, A336, A344). */
@Serializable
data class CaptureSetting(val destination: String = CaptureRequest.DAILY, val timeZone: String? = null)

/**
 * `capture` (T34, A335): a capture stored on the phone. `id` names it, so a retry
 * adds nothing; `capturedAt` (epoch ms) picks the day's note; `remember` makes `destination`
 * the choice every app starts on.
 */
@Serializable
data class CaptureRequest(
    val id: String,
    val text: String,
    val destination: String,
    val capturedAt: Long,
    val remember: Boolean = false,
    /** The time zone the day and time are read in, as it was when the capture was made (A344). */
    val timeZone: String? = null,
    /** A web clip (PEN-213): always a new Inbox note, titled by the page, its address kept as `source`. */
    val clip: CaptureClip? = null,
) {
    companion object {
        /** Today's note, under `## Captures`. */
        const val DAILY = "daily"

        /** A new note in the Inbox folder. */
        const val INBOX = "inbox"
    }
}

/** A web clip's note (PEN-213): its title, and the page's address after redirects. */
@Serializable
data class CaptureClip(val title: String, val source: String)

/** A page read by the engine page (PEN-213, `@penmoss/editor/clip`'s ReadPage): sent back to compose. */
@Serializable
data class ClipRead(val page: kotlinx.serialization.json.JsonObject) {
    /** The pictures the page shows, by address: the phone fetches and stores them. */
    val pictures: List<String>
        get() = (page["pictures"] as? kotlinx.serialization.json.JsonArray).orEmpty()
            .mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { p -> p.isString }?.content }

    /** Whether Readability found an article; a page its scripts draw has none. */
    val hasText: Boolean
        get() = (page["html"] as? kotlinx.serialization.json.JsonPrimitive)?.isString == true
}

/** What the engine page composes a clip's note from (PEN-213). */
@Serializable
data class ClipComposeRequest(
    val url: String,
    val finalUrl: String,
    val text: String,
    val page: kotlinx.serialization.json.JsonObject? = null,
    /** Each picture stored: its address → its `attachments/…` path. */
    val stored: Map<String, String> = emptyMap(),
    val screenshot: ClipShot? = null,
)

@Serializable
data class ClipShot(val path: String, val cut: Boolean)

/** A clip's note: title, Markdown body, and the `source` property. */
@Serializable
data class ClipNote(val title: String, val body: String, val source: String)

@Serializable
data class CaptureReply(val id: String, val noteId: String, val destination: String, val changed: Boolean = false)

@Serializable
data class TreeFolder(
    val id: String,
    val name: String,
    val parentId: String? = null,
    val position: String = "",
    val sortMode: String = "manual",
    val keyPrefix: String? = null,
    val keyFloor: Int = 0,
    val keyInherit: Boolean = true,
)

@Serializable
data class TreeNote(
    val id: String,
    val folderId: String? = null,
    val position: String = "",
    /** A daily or weekly note's kind and period (T40 P5): regular notes carry neither. */
    val kind: String? = null,
    val period: String? = null,
    /** Reserved auto-incrementing note key (e.g. `PEN-342`), when set. */
    val key: String? = null,
)

@Serializable
data class SetNoteKeyReply(val id: String, val key: String? = null)

@Serializable
data class SetFolderKeysReply(
    val id: String,
    val name: String,
    val keyPrefix: String? = null,
    val keyFloor: Int = 0,
    val keyInherit: Boolean = true,
)

@Serializable
data class MigrateFolderKeysItem(
    val id: String,
    val key: String,
    val oldTitle: String,
    val newTitle: String,
)

@Serializable
data class MigrateFolderKeysReply(
    val prefix: String? = null,
    val floor: Int = 0,
    val applied: Boolean = false,
    val items: List<MigrateFolderKeysItem> = emptyList(),
)

/** The filters of a search on the phone (T40 P6, FD3); null: no filter. */
data class SearchFilters(
    /** A folder, with its subfolders. */
    val folderId: String? = null,
    /** A tag, with the tags nested under it. */
    val tag: String? = null,
    /** Updated at or after this time (epoch ms). */
    val updatedAfter: Long? = null,
) {
    val none: Boolean get() = folderId == null && tag == null && updatedAfter == null
}

/** The id of a note the engine made or found (`dailyNote`). */
@Serializable
data class NoteRef(val id: String, val title: String? = null)

/** The sample notes `sampleNotes` wrote (PEN-211): the guide's id, null for none. */
@Serializable
data class SampleNotesRef(val id: String? = null)

/** A daily or weekly note `dailyNote` filed in the Journal (T40 P5): its id. */
@Serializable
data class DailyNoteRef(val id: String, val created: Boolean = false)

/** One tag of `tags` and how many notes carry it (T18). */
/** A folder a note is in, null being the top level: a move's precondition (A359). */
data class InFolder(val folderId: String?)

/** A folder as the folder intent routes answer it (T40 P4, NT2–NT7). */
@Serializable
data class FolderRef(
    val id: String,
    val name: String,
    val parentId: String? = null,
    val sortMode: String = "manual",
)

/** Where `moveNote` filed the note (A757): the folder the engine used. */
data class FiledNote(val folderId: String?)

/** A manual-order anchor among notes or folders (NT7): immediately before or after the sibling. */
data class NotePlace(val before: String? = null, val after: String? = null)

/** A manual-order anchor among a folder's subfolders (NT7). */
data class FolderPlace(val before: String? = null, val after: String? = null)

/**
 * Changes to a folder (T40 P4): only set fields are sent. `fromName` and
 * `fromParentId` are preconditions when [checkName] and [checkParent]: the
 * change is refused when the engine no longer holds them, so an older
 * change never undoes a newer one (A359's rule for moves).
 */
data class FolderPatch(
    val name: String? = null,
    val fromName: String? = null,
    val checkName: Boolean = false,
    val parentId: String? = null,
    val changeParent: Boolean = false,
    val fromParentId: String? = null,
    val checkParent: Boolean = false,
    val sortMode: String? = null,
    val place: FolderPlace? = null,
)

@Serializable
data class TagCount(val name: String, val notes: Int = 0)

@Serializable
data class TagList(val tags: List<TagCount> = emptyList())

/** A property the notebook's notes use (PEN-208): its name, its usual type, and how many notes have it. */
@Serializable
data class PropertyName(val name: String, val type: String = "text", val notes: Int = 0)

@Serializable
data class PropertyNameList(val properties: List<PropertyName> = emptyList())

/** `duplicateNote`'s answer (PEN-217): the copy, just after the note in its folder. */
@Serializable
data class DuplicatedNote(val id: String, val title: String = "", val folderId: String? = null)

/** One of the notebook's templates (PEN-363): its subfolder of the Templates folder, and its properties. */
@Serializable
data class TemplateEntry(
    val id: String,
    val title: String,
    val folder: String = "",
    val properties: JsonObject = JsonObject(emptyMap()),
)

/** The notebook's templates (PEN-363); [folderId] is null while no Templates folder is chosen. */
@Serializable
data class TemplateList(val folderId: String? = null, val templates: List<TemplateEntry> = emptyList())

/** A template's content, for the note page to fill in and put in (PEN-363). */
@Serializable
data class TemplateContent(
    val id: String,
    val title: String,
    val markdown: String,
    val tags: List<String> = emptyList(),
    val properties: JsonObject = JsonObject(emptyMap()),
)

/** Merge into Note…'s answer (PEN-373): the note merged into, and how many notes were relinked. */
@Serializable
data class MergedNote(val id: String, val mergedFromId: String, val relinked: Int = 0)

/** Open Random Note's answer (PEN-373): null when no note matches. */
@Serializable
data class RandomNote(val id: String? = null)

/** One of a Select's or Multi-select's options (PEN-267): its text and colour (a badge preset's id). */
@Serializable
data class PropertyOption(val value: String, val colour: String = "slate")

/** What the notebook gives a property name (PEN-267): its type and, for a choice, its options. */
@Serializable
data class PropertySchemaEntry(val type: String, val options: List<PropertyOption> = emptyList())

/** A property's option with how many notes hold it, as Edit Options… counts them. */
@Serializable
data class SchemaOption(val value: String, val colour: String = "slate", val notes: Int = 0)

/** `get_property_schema`'s entry: a typed property name, and a choice's options with their notes. */
@Serializable
data class SchemaProperty(val name: String, val type: String, val options: List<SchemaOption> = emptyList())

@Serializable
data class PropertySchemaList(val properties: List<SchemaProperty> = emptyList())

/** One row of the Properties screen (PEN-377): a property, its type, its notes and options. */
@Serializable
data class PropertyRow(
    val name: String,
    val type: String = "text",
    val notes: Int = 0,
    val options: List<PropertyOption> = emptyList(),
)

@Serializable
data class PropertyRowList(val properties: List<PropertyRow> = emptyList())

/**
 * Rename…'s answer (PEN-377): the notes and bases changed, the notes that already had a different
 * value under the new name and kept it (B4), and the undo id for the snackbar's Undo (B3).
 */
@Serializable
data class PropertyRenamed(
    val from: String,
    val to: String,
    val notes: List<String> = emptyList(),
    val bases: List<String> = emptyList(),
    val kept: List<String> = emptyList(),
    val undo: String = "",
)

/** A note that has a property, on the Properties screen's Notes With list (PEN-377). */
@Serializable
data class PropertyNote(val id: String, val title: String = "")

@Serializable
data class PropertyNoteList(val notes: List<PropertyNote> = emptyList())

/** Delete…'s answer (PEN-377): the notes it changed. */
@Serializable
data class PropertyDeleted(val name: String, val notes: List<String> = emptyList(), val undo: String = "")

/** A rename's or delete's Undo (B3): the notes and bases put back. */
@Serializable
data class PropertyUndone(val notes: List<String> = emptyList(), val bases: List<String> = emptyList())

/** The engine page's `setPropertySchema` answer: the type and options now, and the notes changed. */
@Serializable
data class PropertySchemaSet(
    val name: String,
    val type: String? = null,
    val options: List<PropertyOption> = emptyList(),
    val notes: List<String> = emptyList(),
)

/** The engine page's `createBase` answer (PEN-27): the new base's id. */
@Serializable
data class CreatedBase(val id: String)

/** A plugin's kind as `plugins` gives it (PEN-296). */
@Serializable
data class PluginKindSummary(
    val kind: String,
    val id: String,
    val name: String,
    val icon: String,
    val extension: String,
    val newTitle: String? = null,
    /** How its viewer shows an item (PEN-297 T6: Pages' Preview, Side by Side, Source). */
    val views: List<PluginKindView> = emptyList(),
    /** New <Kind>… asks what it should be, for an agent to build (A1874). */
    val describable: Boolean = false,
)

/** One way a kind's viewer shows an item; a `wide` one only where there's room. */
@Serializable
data class PluginKindView(val id: String, val title: String, val wide: Boolean = false)

/** A plugin as Settings → Plugins shows it (PEN-296), in the web's words (`describeRegistry`). */
@Serializable
data class PluginSummary(
    val id: String,
    val name: String,
    val version: String,
    val author: String,
    val description: String,
    val shipped: Boolean,
    val folder: String? = null,
    /** Where Install from GitHub took it from (PEN-296 T9). */
    val origin: PluginOriginSummary? = null,
    /** `on`, `off` or `paused` (asks for more than it was allowed). */
    val status: String,
    val adds: String,
    val asks: List<String> = emptyList(),
    val permissions: List<String> = emptyList(),
    val network: List<String> = emptyList(),
    val kinds: List<PluginKindSummary> = emptyList(),
    /** Its block types' ids (PEN-296 T10): the note's page gets its files when it has any. */
    val blocks: List<String> = emptyList(),
    /** Its block types as Search's actions offer them in a note (PEN-296 T5), but Excalidraw's. */
    val inserts: List<PluginBlockInsert> = emptyList(),
    /** Turn On…'s rows (PEN-331): what it adds, and what it may reach. */
    val addRows: List<TurnOnRow> = emptyList(),
    val askRows: List<TurnOnRow> = emptyList(),
    /** Its suggesters and editor actions run in a frame of its own (API 2, PEN-367). */
    val service: Boolean = false,
    /** Its own settings (API 2), chosen on each device and never in the notebook (A1810). */
    val settings: List<PluginSettingSummary> = emptyList(),
    /** What it lets you give an icon (PEN-371): `note`, `folder` or `tag`. */
    val icons: List<String> = emptyList(),
    /** Its layouts for bases (PEN-376), such as Maps' Map: drawn by its frame on the base's screen. */
    val layouts: List<PluginLayoutSummary> = emptyList(),
    /** The code blocks it draws, such as Mermaid's diagrams (PEN-389), drawn by the note's page. */
    val codeBlocks: List<PluginCodeBlockSummary> = emptyList(),
    /** The note facts it works out, such as Token Count (PEN-389), for the Info sheet. */
    val noteFields: List<PluginNoteFieldSummary> = emptyList(),
    /** The app's features it turns on (PEN-389), such as `lineSymbols`. */
    val features: List<String> = emptyList(),
    /** Its features are all the whole app's: listed under the Primary Notebook only. */
    val appWide: Boolean = false,
    /** The phone has none of its features (Hover Previews, Saved Workspaces): not listed. */
    val notOnAndroid: Boolean = false,
)

/** A code block a plugin draws (PEN-389): its fence's language, its name, and the slash item's. */
@Serializable
data class PluginCodeBlockSummary(val language: String, val title: String, val insert: PluginCodeBlockInsert? = null)

@Serializable
data class PluginCodeBlockInsert(
    val title: String,
    val command: String? = null,
    val keywords: List<String> = emptyList(),
)

/** A note fact a plugin works out (PEN-389): its id and its name. */
@Serializable
data class PluginNoteFieldSummary(val id: String, val title: String)

/**
 * A plugin's layout for bases (PEN-376): the `type` a view names, its name and icon, and its
 * options (View Settings' rows: `key`, `label`, `type` and each type's own fields), as its manifest
 * gives them; the engine page reads the options' properties for its frame.
 */
@Serializable
data class PluginLayoutSummary(
    val type: String,
    val name: String,
    val icon: String = "",
    val entry: String = "",
    val options: List<JsonObject> = emptyList(),
)

/** One of a plugin's settings (API 2): a choice of options, or a toggle, with its default. */
@Serializable
data class PluginSettingSummary(
    val id: String,
    val title: String,
    val help: String? = null,
    /** `select` or `toggle`. */
    val type: String,
    val options: List<PluginSettingOption> = emptyList(),
    /** An option's id for a select, true or false for a toggle. */
    val default: JsonPrimitive,
)

/** One option of a plugin's select setting. */
@Serializable
data class PluginSettingOption(val id: String, val title: String)

/** One row of Turn On… (PEN-331): an icon's name, what it is, and where it shows or what it reaches. */
@Serializable
data class TurnOnRow(val icon: String, val name: String, val detail: String)

/**
 * Where Install from GitHub took a plugin from (PEN-296 T9): its repository, and the release (or
 * the branch and commit); [version] names it (`v0.2.0`, `main @1a2b3c4`).
 */
@Serializable
data class PluginOriginSummary(
    val repo: String,
    val release: String? = null,
    val branch: String? = null,
    val commit: String? = null,
    val version: String = "",
)

/** What a plugin from GitHub adds and asks (PEN-296 T9), as the engine page read its archive. */
@Serializable
data class PluginPreview(
    val id: String,
    val name: String,
    val author: String,
    val description: String,
    val version: String,
    val repo: String,
    val adds: String,
    val asks: List<String> = emptyList(),
    /** What it asks beyond what the one in the notebook did. */
    val more: List<String> = emptyList(),
    val bytes: Long = 0,
    /** One of this id is in the notebook already: installing it updates it. */
    val update: Boolean = false,
    /** The engine page keeps what it previewed: [NotebookApi.installPlugin] names it by this. */
    val staged: String? = null,
)

/** An installed plugin's id and its folder in `.penmoss/plugins`. */
@Serializable
data class PluginInstalled(val id: String, val folder: String)

/** A block type as the palette offers it (PEN-296 T5): `Insert: …`, and the slash item that inserts one. */
@Serializable
data class PluginBlockInsert(val title: String, val item: String)

/** A folder in `.penmoss/plugins` that can't load, and why. */
@Serializable
data class BrokenPluginSummary(val folder: String, val problems: List<String> = emptyList())

/** The engine page's `plugins` answer (PEN-296). */
@Serializable
data class PluginsSummary(
    val plugins: List<PluginSummary> = emptyList(),
    val broken: List<BrokenPluginSummary> = emptyList(),
)

/** Guided New Base's notes (PEN-274): a folder's (by path, its folders' too), a tag's, or every note. */
data class NewBaseSource(val kind: String, val path: String = "", val tag: String = "") {
    val json: JsonObject
        get() = JsonObject(
            buildMap {
                put("kind", JsonPrimitive(kind))
                if (kind == FOLDER) put("path", JsonPrimitive(path))
                if (kind == TAG) put("tag", JsonPrimitive(tag))
            },
        )

    companion object {
        const val FOLDER = "folder"
        const val TAG = "tag"
        const val EVERY = "every"
        fun folder(path: String) = NewBaseSource(FOLDER, path = path)
        fun tag(tag: String) = NewBaseSource(TAG, tag = tag)
        val every = NewBaseSource(EVERY)
    }
}

/**
 * What Guided New Base's steps chose (PEN-274): the notes, the properties shown after Name, the
 * first view's layout (`table`, `kanban`, `cards`), a Board's lanes (a property or `file.folder`)
 * and Cards' pictures (`none`, `first`, or `p:<property>`, as the Mac's Picture From).
 */
data class NewBaseChoice(
    val source: NewBaseSource,
    val properties: List<String>,
    val layout: String,
    val lanes: String? = null,
    val picture: String? = null,
) {
    val json: JsonObject
        get() = JsonObject(
            buildMap {
                put("source", source.json)
                put("properties", JsonArray(properties.map(::JsonPrimitive)))
                put("layout", JsonPrimitive(layout))
                lanes?.let { put("lanes", JsonPrimitive(it)) }
                picture?.let {
                    put(
                        "picture",
                        if (it.startsWith("p:")) JsonObject(mapOf("property" to JsonPrimitive(it.removePrefix("p:")))) else JsonPrimitive(it),
                    )
                }
            },
        )
}

/** A folder in Guided New Base's tree: its path, and how many notes it holds, its folders' too. */
@Serializable
data class NewBaseFolder(val path: String, val count: Int = 0)

/** A tag Guided New Base offers, and how many notes have it. */
@Serializable
data class NewBaseTag(val tag: String, val count: Int = 0)

/** A property the chosen notes have: its type, its kind as Properties says it, and how many have it. */
@Serializable
data class NewBaseProperty(val id: String, val type: String = "text", val kind: String = "", val count: Int = 0)

/** A Board's lane choice (a Select, or Folder) and the lanes it makes, in order. */
@Serializable
data class NewBaseLanes(val id: String, val label: String, val values: List<String> = emptyList())

/** One of the Notes step's three ways (`folder`, `tag`, `every`) and its words. */
@Serializable
data class NewBaseScope(val kind: String, val label: String)

/** One of the Layout step's layouts (`table`, `kanban`, `cards`), its name and its line. */
@Serializable
data class NewBaseLayout(val type: String, val label: String, val help: String = "")

/**
 * The engine page's `guideNewBase` answer (PEN-274): what Guided New Base's steps show for a
 * source, their words from core, as the Mac's dialog has them. [layoutWords] comes with a choice.
 */
@Serializable
data class NewBaseGuide(
    val scopes: List<NewBaseScope> = emptyList(),
    val layouts: List<NewBaseLayout> = emptyList(),
    val total: Int = 0,
    val folders: List<NewBaseFolder> = emptyList(),
    val tags: List<NewBaseTag> = emptyList(),
    val count: Int = 0,
    val properties: List<NewBaseProperty> = emptyList(),
    val lanes: List<NewBaseLanes> = emptyList(),
    val picture: JsonElement = JsonPrimitive("none"),
    val name: String = "",
    val sourceWords: String = "",
    val layoutWords: String? = null,
) {
    /** Cards' first picture source, as [NewBaseChoice.picture] says it. */
    val pictureChoice: String
        get() = when (val each = picture) {
            is JsonObject -> (each["property"] as? JsonPrimitive)?.content?.let { "p:$it" } ?: "none"
            is JsonPrimitive -> each.content
            else -> "none"
        }
}

/**
 * `transferTake`'s answer (PEN-217): each note's and folder's copy by its original's
 * id, and the files neither notebook had, so not copied.
 */
@Serializable
data class TakenBundle(
    val notes: Map<String, String> = emptyMap(),
    val folders: Map<String, String> = emptyMap(),
    val missingFiles: Int = 0,
)

/** `transferRemove`'s answer (PEN-217): the originals put in Trash after a move. */
@Serializable
data class RemovedItems(val notes: List<String> = emptyList(), val folders: List<String> = emptyList())

/** `transferBundle`'s answer (PEN-217): what crosses, passed on to the other notebook as it is. */
@Serializable
data class TransferBundleReply(val bundle: kotlinx.serialization.json.JsonObject)

/** `renameTag`'s answer (T24; T40 P6, TG3): the rename started, and the notes it covers. */
@Serializable
data class TagRenameReply(val from: String, val to: String, val notes: List<String> = emptyList())

/** One change on the Tags screen (PEN-216): [from] renamed or merged into [to], or deleted when [to] is null. */
@Serializable
data class TagChange(val from: String, val to: String?)

/** `changeTags`'s body. */
@Serializable
data class TagChanges(val changes: List<TagChange>)

/**
 * What a tag change or its Undo did (PEN-216): the notes it changed, each touched tag's
 * description now ('' for none), and the change's undo id (none for an Undo).
 */
@Serializable
data class TagChangeReply(val notes: List<String> = emptyList(), val descriptions: Map<String, String> = emptyMap(), val undo: String? = null)

/** One checklist item or checkbox line symbol across notes (PEN-214). */
@Serializable
data class TaskItem(
    val noteId: String,
    val shortId: String = "",
    val noteTitle: String = "",
    val noteKey: String? = null,
    val folderId: String? = null,
    val updatedAt: Long = 0,
    val index: Int = 0,
    val kind: String = "taskItem",
    val checked: Boolean = false,
    val text: String = "",
    val heading: String? = null,
    /** The [TaskHead] it is under. */
    val head: String = "",
    /** [text] without its due date: what a list shows. */
    val words: String = text,
    /** `2026-12-24` (PEN-434), and as a list says it: `Tomorrow`, `Fri 25 Dec`. */
    val due: String? = null,
    val dueLabel: String? = null,
    /** Due before today, or today, and not done. */
    val late: Boolean = false,
    val dueToday: Boolean = false,
)

/** A heading on the Tasks page, a note's or a due section's, and how many tasks are under it. */
@Serializable
data class TaskHead(val id: String, val title: String = "", val count: Int = 0)

/** A day the due date sheet offers: `Tomorrow`, `2026-12-24`, `Thu 24 Dec`. */
@Serializable
data class DueChoice(val title: String, val date: String, val detail: String = "")

@Serializable
data class TaskListReply(
    val tasks: List<TaskItem> = emptyList(),
    /** The headings of [tasks], in order. */
    val heads: List<TaskHead> = emptyList(),
    val total: Int = 0,
    /** There are more than [tasks]. */
    val truncated: Boolean = false,
    val choices: List<DueChoice> = emptyList(),
    /** Today in the notebook's time zone. */
    val today: String = "",
)

/** What `setTaskDue` did (PEN-434): the task as it is now, and the due date it had. */
@Serializable
data class TaskDueReply(
    val changed: Boolean = false,
    val index: Int = 0,
    val text: String = "",
    val due: String? = null,
    val previous: String? = null,
    /** [due] in a sentence after “due”: `tomorrow`, `on Fri 25 Dec`. */
    val said: String? = null,
)

@Serializable
data class ToggleTaskReply(
    val id: String = "",
    val shortId: String = "",
    val toggled: Boolean = false,
    val index: Int = 0,
    val checked: Boolean = false,
    val text: String = "",
)

/** What `trashNote` answers (T40 P3a): the folder it was in (null: the top level) and when. */
@Serializable
data class TrashedNote(
    val folderId: String? = null,
    val deletedAt: Long = 0,
    /** The index seq the move was made after: `changes` rows with a higher seq show it. */
    val seq: Long = 0,
)

/**
 * What `restoreNote` answers: the folder it was deleted from (null: the top
 * level, or unknown), whether it was in Trash, and the index seq the restore was made after.
 */
@Serializable
data class RestoredNote(val folderId: String? = null, val restored: Boolean = true, val seq: Long = 0)

/** One note `trash` lists (T21): deleted on any device, purged 30 days after [deletedAt]. */
@Serializable
data class TrashListed(
    val id: String,
    val title: String = "",
    val deletedAt: Long = 0,
    val updatedAt: Long = 0,
    /** Who moved it there (T42, #113, A574; T40 NT30, A655): absent when no one is recorded. */
    @Serializable(with = DeletedBySerializer::class)
    val deletedBy: FolderDeleter? = null,
)

@Serializable
data class TrashList(val notes: List<TrashListed> = emptyList())

/**
 * Who deleted a folder, or moved a note to Trash, as the engine recorded it (T42, A560, A574): a
 * device's or an agent's name. A malformed one names no one ([DeletedBySerializer], `deletedByText`).
 */
@Serializable
data class FolderDeleter(val label: String = "", val kind: String = "device")

/**
 * Reads `deletedBy` as the web's `parseDeletedBy` (review N4): an object with a non-blank string
 * `label` (trimmed) and a `kind` of "agent" or "device", else null. Any other value, a string or a
 * number say, names no one instead of failing the whole Trash list.
 */
object DeletedBySerializer : KSerializer<FolderDeleter?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): FolderDeleter? {
        val value = (decoder as? JsonDecoder)?.decodeJsonElement() as? JsonObject ?: return null
        val label = value["label"].stringOrNull?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val kind = value["kind"].stringOrNull?.takeIf { it == "agent" || it == "device" } ?: return null
        return FolderDeleter(label, kind)
    }

    override fun serialize(encoder: Encoder, value: FolderDeleter?) {
        val json = encoder as JsonEncoder
        json.encodeJsonElement(value?.let { json.json.encodeToJsonElement(FolderDeleter.serializer(), it) } ?: JsonNull)
    }
}

/**
 * One deleted folder `folderTrash` lists (T42, A560; T40 P9, NT25): where it was,
 * when and by whom it was deleted, and what it held (its subfolders at any depth, their notes).
 */
@Serializable
data class TrashedFolderListed(
    val id: String,
    val name: String = "Untitled folder",
    val parentId: String? = null,
    val deletedAt: Long = 0,
    @Serializable(with = DeletedBySerializer::class)
    val deletedBy: FolderDeleter? = null,
    val folders: Int = 0,
    val notes: Int = 0,
)

@Serializable
data class FolderTrashList(val folders: List<TrashedFolderListed> = emptyList())

/**
 * `restoreFolder` (T40 P9, NT25): whether it was in Trash, whether the folder it
 * was in is gone (it then comes back in the nearest folder above that still exists, A757,
 * named by [RestoredFolder.parentId]), the notes put back, and those left where they were moved since.
 */
@Serializable
data class RestoredFolder(
    val id: String = "",
    val restored: Boolean = false,
    val parentGone: Boolean = false,
    val notes: Int = 0,
    val skipped: List<String> = emptyList(),
    /** Where it came back (A757): a folder's id, or null for the top level. */
    val parentId: String? = null,
)

/** The agent token an activity entry names (T42, A561). */
@Serializable
data class ActivityActor(val id: String, val label: String = "")

/**
 * One change an agent token made to folders, note places, settings or tags (`agentActivity`,
 * T42, A561; T40 P9, AC11), newest first, and whether it was undone.
 */
@Serializable
data class AgentActivityEntry(
    val id: Long,
    val at: Long = 0,
    val actor: ActivityActor,
    val kinds: List<String> = emptyList(),
    val summary: String = "",
    val undoneAt: Long? = null,
    val undoneBy: String? = null,
)

@Serializable
data class AgentActivityList(val entries: List<AgentActivityEntry> = emptyList())

/** `undoAgentActivity`: undone, or undone before; [notice] says what it could not put back. */
@Serializable
data class ActivityUndone(val id: Long = 0, val undone: Boolean = true, val alreadyUndone: Boolean = false, val notice: String? = null)

/**
 * A search read by the engine page (PEN-378): what its operators, Match Case and aliases found,
 * best first, matched words marked with U+0002…U+0003, and a notice for a query it could not
 * read (an unreadable regular expression).
 */
@Serializable
data class NoteSearchReply(
    val results: List<Hit> = emptyList(),
    val notice: String? = null,
) {
    @Serializable
    data class Hit(
        val id: String,
        val title: String = "",
        val titleHighlighted: String = "",
        val snippet: String = "",
        val tags: List<String> = emptyList(),
        val updatedAt: Long = 0,
    )
}

/** The engine page's `graphExtras` (PEN-379): what the graph draws that Room does not keep. */
@Serializable
data class GraphExtrasReply(val notes: List<Note> = emptyList()) {
    @Serializable
    data class Note(
        val id: String,
        /** Its links to notes that do not exist, by the name written. */
        val unresolved: List<String> = emptyList(),
        val attachments: List<Attachment> = emptyList(),
    )

    @Serializable
    data class Attachment(val path: String, val name: String = "")
}

/** The engine page's `graphMatches` (PEN-379): every note each search found, in order. */
@Serializable
data class GraphMatchesReply(val ids: List<List<String>> = emptyList())

/**
 * `backlinks` (T16; T40 P7, LK5, LK6): the notes linking to a note, each link
 * with the text around it, and the notes mentioning its title without a link.
 */
@Serializable
data class BacklinksReply(
    val title: String = "",
    val linked: List<LinkedRow> = emptyList(),
    val unlinked: List<MentionRow> = emptyList(),
) {
    /** One link (or embed) of a note to this one, with its block's text ([context]: text or links). */
    @Serializable
    data class LinkedRow(
        val id: String,
        val title: String = "",
        val updatedAt: Long = 0,
        val heading: String? = null,
        val embed: Boolean = false,
        val count: Int = 1,
        val context: List<JsonElement> = emptyList(),
    )

    /** A note mentioning the title: [snippet] marks the matched words with U+0002 and U+0003. */
    @Serializable
    data class MentionRow(
        val id: String,
        val title: String = "",
        val updatedAt: Long = 0,
        val snippet: String = "",
    )
}

/** AI Descriptions for a note on this phone (PEN-161): whether it can describe, and the setting. */
@Serializable
data class AiNoteStatus(val ready: Boolean = false, val effective: AiEffective = AiEffective()) {
    @Serializable
    data class AiEffective(val on: Boolean = false, val source: AiSource = AiSource())

    /** Where the setting comes from: `note`, `folder` (with its name), `notebook` or `global`. */
    @Serializable
    data class AiSource(val level: String = "global", val id: String? = null, val name: String? = null)
}

/** What Generate All covers (A1677): how many tags have no description, and how many there are. */
@Serializable
data class TagsToDescribe(val missing: Int = 0, val all: Int = 0) {
    /** How many go: every tag when [replace], else those with no description. */
    fun count(replace: Boolean): Int = if (replace) all else missing
}

/** What Describe Now came to: the description, or why not (`not-sent`, `offline`, `refused`…). */
@Serializable
data class AiNowAnswer(val ok: Boolean = false, val text: String? = null, val code: String? = null, val message: String? = null)

/** A base's column (PEN-268): its id as the view's `order` writes it, and its name. */
@Serializable
data class BaseQueryColumn(val id: String, val label: String)

/**
 * A row of a base's view: the note, its path, each column's value as JSON, and the type of each
 * value whose JSON is text standing for more (`date`, `link`, `url`, `duration` …).
 */
@Serializable
data class BaseQueryRow(
    val id: String,
    val path: String,
    val key: String? = null,
    val values: Map<String, JsonElement> = emptyMap(),
    val types: Map<String, String> = emptyMap(),
    val errors: Map<String, String> = emptyMap(),
)

@Serializable
data class BaseQuerySummary(val name: String, val value: JsonElement = JsonNull, val type: String? = null, val error: String? = null)

/** A group of a view: the value its rows share (null: none), its rows on this page, its summaries. */
@Serializable
data class BaseQueryGroup(
    val key: JsonElement = JsonNull,
    val label: String,
    val count: Int,
    val rows: List<String> = emptyList(),
    val summaries: Map<String, BaseQuerySummary> = emptyMap(),
)

/** A filter, formula, sort, group or summary that couldn't be worked out, and where in its text. */
@Serializable
data class BaseQueryProblem(val where: String, val text: String, val name: String? = null, val message: String, val start: Int, val end: Int)

@Serializable
data class BaseQueryView(val id: String, val name: String, val type: String)

@Serializable
data class BaseQueryBase(val id: String, val title: String)

/** `queryBase`'s answer (PEN-268). */
@Serializable
data class BaseQueryReply(
    val base: BaseQueryBase,
    val view: BaseQueryView,
    val columns: List<BaseQueryColumn> = emptyList(),
    val rows: List<BaseQueryRow> = emptyList(),
    val groups: List<BaseQueryGroup>? = null,
    val summaries: Map<String, BaseQuerySummary> = emptyMap(),
    val total: Int,
    val shown: Int,
    val offset: Int = 0,
    val next: Int? = null,
    val problems: List<BaseQueryProblem> = emptyList(),
)
