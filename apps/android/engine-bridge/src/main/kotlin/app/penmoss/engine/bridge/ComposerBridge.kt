package app.penmoss.engine.bridge

import app.penmoss.engine.api.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/*
 * Templates and Note Composer (PEN-363, PEN-373): the bridge messages for a template put in at the
 * caret (or into a new note, [ComposerToEditor.InsertTemplate] with `fresh`), a plugin's questions
 * before it fills one (Templater's `{{prompt:…}}`), a folder's template, Extract to New Note…, and
 * the Links tab's Outgoing Links. The page fills a template as the Mac does (core's placeholders,
 * then the plugins on), as it holds the note and the plugins' services. The page's side is in
 * `apps/android/editor/src/to-editor.ts` and `from-editor.ts`; `bridge-v1.json` holds an example of each.
 */

/** What Extract leaves where the text was. */
enum class LeaveBehind(val wire: String) {
    LINK("link"),
    EMBED("embed"),
    NOTHING("nothing"),
    ;

    companion object {
        fun of(wire: String?): LeaveBehind? = entries.firstOrNull { it.wire == wire }
    }
}

/** A question a plugin asks before it fills a template: its key, its label and what it starts with. */
data class TemplateQuestion(val name: String, val label: String, val value: String)

/** A note the open one links to; [noteId] null while it is not made yet (Not Created). */
data class OutgoingLink(val noteId: String?, val title: String)

/** Another note the open one names without a link, and how many times. */
data class OutgoingMention(val id: String, val title: String, val count: Int)

sealed interface ComposerToEditor : ToEditor {
    val noteId: String

    /**
     * A template to put in at the caret: its [title], [markdown], [tags] and [properties] (as the
     * engine's `templateContent` gives them). [fresh]: a new note made from it, which the template's
     * title names when it has a placeholder and the note none.
     */
    data class InsertTemplate(
        override val noteId: String,
        val title: String,
        val markdown: String,
        val tags: List<String>,
        val properties: JsonObject,
        val fresh: Boolean,
    ) : ComposerToEditor

    /** A new note in [folder] (its path): the plugins that choose folder templates pick one of [templates]. */
    data class FolderTemplate(override val noteId: String, val folder: String, val templates: JsonArray) :
        ComposerToEditor

    /** The answers to [ComposerFromEditor.TemplateQuestions] [request], by name; null: cancelled. */
    data class TemplateAnswers(override val noteId: String, val request: Int, val answers: Map<String, String>?) :
        ComposerToEditor

    /** Extract to New Note…: the page says what it would take ([ComposerFromEditor.ExtractAsk]). */
    data class Extract(override val noteId: String) : ComposerToEditor

    /** Extract it: to a new note titled [title] in [folderId] (null: the top level), leaving [leave]. */
    data class ExtractTo(
        override val noteId: String,
        val request: Int,
        val title: String,
        val folderId: String?,
        val leave: LeaveBehind,
    ) : ComposerToEditor

    /** The Links tab asks for the note's Outgoing Links ([ComposerFromEditor.Outgoing]). */
    data class Outgoing(override val noteId: String) : ComposerToEditor

    /** Outgoing Links' Link: every mention of [target] (a note id) becomes a link to it. */
    data class LinkMention(override val noteId: String, val target: String) : ComposerToEditor

    /** Outgoing Links' Create: the note a link names is made, the links pointed at it, and opened. */
    data class CreateLinked(override val noteId: String, val title: String) : ComposerToEditor
}

sealed interface ComposerFromEditor : FromEditor {
    val noteId: String

    /** Template… in the + sheet: the app shows its templates (the page puts the one picked in). */
    data class PickTemplate(override val noteId: String) : ComposerFromEditor

    /** A plugin's questions before it fills a template, answered by [ComposerToEditor.TemplateAnswers]. */
    data class TemplateQuestions(
        override val noteId: String,
        val request: Int,
        val plugin: String,
        val questions: List<TemplateQuestion>,
    ) : ComposerFromEditor

    /** The template a plugin chose for this new note ([ComposerToEditor.FolderTemplate]). */
    data class TemplateWanted(override val noteId: String, val templateId: String) : ComposerFromEditor

    /** What Extract would take, titled [title]; both null when there is nothing to take. */
    data class ExtractAsk(override val noteId: String, val request: Int?, val title: String?) : ComposerFromEditor

    /** The note Extract made, for the app to store in [folderId] (null: the top level). */
    data class Extracted(override val noteId: String, val note: PageNote, val folderId: String?) : ComposerFromEditor

    /** The answer to [ComposerToEditor.Outgoing], and again after each change while it is asked. */
    data class Outgoing(
        override val noteId: String,
        val links: List<OutgoingLink>,
        val mentions: List<OutgoingMention>,
    ) : ComposerFromEditor
}

object ComposerBridge {
    const val MAX_TEMPLATE_CHARS = 200_000
    const val MAX_QUESTIONS = 20
    const val MAX_TEXT = 2_000
    const val MAX_TITLE = 500
    const val MAX_LISTED = 500

    fun encode(builder: JsonObjectBuilder, message: ComposerToEditor) = with(builder) {
        put("type", typeOf(message))
        put("noteId", message.noteId)
        when (message) {
            is ComposerToEditor.InsertTemplate -> {
                put("template", buildTemplate(message))
                put("fresh", message.fresh)
            }
            is ComposerToEditor.FolderTemplate -> {
                put("folder", message.folder)
                put("templates", message.templates)
            }
            is ComposerToEditor.TemplateAnswers -> {
                put("request", message.request)
                put(
                    "answers",
                    message.answers?.let { answers -> JsonObject(answers.mapValues { JsonPrimitive(it.value) }) } ?: JsonNull,
                )
            }
            is ComposerToEditor.ExtractTo -> {
                put("request", message.request)
                put("title", message.title)
                put("folderId", message.folderId?.let(::JsonPrimitive) ?: JsonNull)
                put("leave", message.leave.wire)
            }
            is ComposerToEditor.LinkMention -> put("target", message.target)
            is ComposerToEditor.CreateLinked -> put("title", message.title)
            is ComposerToEditor.Extract, is ComposerToEditor.Outgoing -> Unit
        }
    }

    fun encode(builder: JsonObjectBuilder, message: ComposerFromEditor) = with(builder) {
        put("type", typeOf(message))
        put("noteId", message.noteId)
        when (message) {
            is ComposerFromEditor.PickTemplate -> Unit
            is ComposerFromEditor.TemplateQuestions -> {
                put("request", message.request)
                put("plugin", message.plugin)
                putJsonArray("questions") {
                    for (question in message.questions) {
                        addJsonObject {
                            put("name", question.name)
                            put("label", question.label)
                            put("value", question.value)
                        }
                    }
                }
            }
            is ComposerFromEditor.TemplateWanted -> put("templateId", message.templateId)
            is ComposerFromEditor.ExtractAsk -> {
                put("request", message.request?.let(::JsonPrimitive) ?: JsonNull)
                put("title", message.title?.let(::JsonPrimitive) ?: JsonNull)
            }
            is ComposerFromEditor.Extracted -> {
                note(message.note)
                put("folderId", message.folderId?.let(::JsonPrimitive) ?: JsonNull)
            }
            is ComposerFromEditor.Outgoing -> {
                putJsonArray("links") {
                    for (link in message.links) {
                        addJsonObject {
                            put("noteId", link.noteId?.let(::JsonPrimitive) ?: JsonNull)
                            put("title", link.title)
                        }
                    }
                }
                putJsonArray("mentions") {
                    for (mention in message.mentions) {
                        addJsonObject {
                            put("id", mention.id)
                            put("title", mention.title)
                            put("count", mention.count)
                        }
                    }
                }
            }
        }
    }

    /** One of these messages to the page, or null (malformed, or not one of these). */
    fun decodeToEditor(type: String?, noteId: String, value: JsonObject): ComposerToEditor? = when (type) {
        "insertTemplate" -> {
            val template = value["template"] as? JsonObject ?: return null
            ComposerToEditor.InsertTemplate(
                noteId,
                template.string("title")?.takeIf { it.length <= MAX_TITLE } ?: return null,
                template.string("markdown")?.takeIf { it.length <= MAX_TEMPLATE_CHARS } ?: return null,
                template.strings("tags") ?: return null,
                template["properties"] as? JsonObject ?: return null,
                value.flag("fresh") ?: return null,
            )
        }
        "folderTemplate" -> ComposerToEditor.FolderTemplate(
            noteId,
            value.string("folder")?.takeIf { it.length <= MAX_TEXT } ?: return null,
            (value["templates"] as? JsonArray)?.takeIf { it.size <= MAX_LISTED } ?: return null,
        )
        "templateAnswers" -> ComposerToEditor.TemplateAnswers(
            noteId,
            value.whole("request") ?: return null,
            when (val answers = value["answers"]) {
                is JsonNull -> null
                is JsonObject -> answers.mapValues { (_, answer) ->
                    (answer as? JsonPrimitive)?.takeIf { it.isString && it.content.length <= MAX_TEXT }?.content
                        ?: return null
                }
                else -> return null
            },
        )
        "extract" -> ComposerToEditor.Extract(noteId)
        "extractTo" -> ComposerToEditor.ExtractTo(
            noteId,
            value.whole("request") ?: return null,
            value.string("title")?.takeIf { it.length <= MAX_TITLE } ?: return null,
            when (val folder = value["folderId"]) {
                is JsonNull -> null
                else -> (folder as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotEmpty() }?.content ?: return null
            },
            LeaveBehind.of(value.string("leave")) ?: return null,
        )
        "outgoing" -> ComposerToEditor.Outgoing(noteId)
        "linkMention" -> ComposerToEditor.LinkMention(
            noteId,
            value.string("target")?.takeIf(BridgeProtocol.NOTE_ID::matches) ?: return null,
        )
        "createLinked" -> ComposerToEditor.CreateLinked(
            noteId,
            value.string("title")?.takeIf { it.isNotBlank() && it.length <= MAX_TITLE } ?: return null,
        )
        else -> null
    }

    /** One of these messages from the page, or null (malformed, or not one of these). */
    fun decodeFromEditor(type: String?, noteId: String, value: JsonObject): ComposerFromEditor? = when (type) {
        "pickTemplate" -> ComposerFromEditor.PickTemplate(noteId)
        "templateQuestions" -> {
            val list = (value["questions"] as? JsonArray)?.takeIf { it.isNotEmpty() && it.size <= MAX_QUESTIONS }
                ?: return null
            ComposerFromEditor.TemplateQuestions(
                noteId,
                value.whole("request") ?: return null,
                value.string("plugin")?.takeIf { it.isNotBlank() && it.length <= MAX_TITLE } ?: return null,
                list.map { each ->
                    val item = each as? JsonObject ?: return null
                    TemplateQuestion(
                        item.string("name")?.takeIf { it.isNotEmpty() && it.length <= MAX_TEXT } ?: return null,
                        item.string("label")?.takeIf { it.length <= MAX_TEXT } ?: return null,
                        item.string("value")?.takeIf { it.length <= MAX_TEXT * 10 } ?: return null,
                    )
                },
            )
        }
        "templateWanted" -> ComposerFromEditor.TemplateWanted(
            noteId,
            value.string("templateId")?.takeIf(BridgeProtocol.NOTE_ID::matches) ?: return null,
        )
        "extract" -> {
            val request = value["request"]
            val title = value["title"]
            if (request is JsonNull && title is JsonNull) {
                ComposerFromEditor.ExtractAsk(noteId, null, null)
            } else {
                ComposerFromEditor.ExtractAsk(
                    noteId,
                    value.whole("request") ?: return null,
                    value.string("title")?.takeIf { it.length <= MAX_TITLE } ?: return null,
                )
            }
        }
        "extracted" -> ComposerFromEditor.Extracted(
            noteId,
            noteOf(value["note"]) ?: return null,
            when (val folder = value["folderId"]) {
                is JsonNull -> null
                else -> (folder as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotEmpty() }?.content ?: return null
            },
        )
        "outgoing" -> {
            val links = (value["links"] as? JsonArray)?.takeIf { it.size <= MAX_LISTED } ?: return null
            val mentions = (value["mentions"] as? JsonArray)?.takeIf { it.size <= MAX_LISTED } ?: return null
            ComposerFromEditor.Outgoing(
                noteId,
                links.map { each ->
                    val item = each as? JsonObject ?: return null
                    OutgoingLink(
                        when (val id = item["noteId"]) {
                            is JsonNull -> null
                            else -> (id as? JsonPrimitive)?.takeIf { it.isString && BridgeProtocol.NOTE_ID.matches(it.content) }
                                ?.content ?: return null
                        },
                        item.string("title")?.takeIf { it.length <= MAX_TITLE } ?: return null,
                    )
                },
                mentions.map { each ->
                    val item = each as? JsonObject ?: return null
                    OutgoingMention(
                        item.string("id")?.takeIf(BridgeProtocol.NOTE_ID::matches) ?: return null,
                        item.string("title")?.takeIf { it.length <= MAX_TITLE } ?: return null,
                        item.whole("count")?.takeIf { it > 0 } ?: return null,
                    )
                },
            )
        }
        else -> null
    }

    private fun buildTemplate(message: ComposerToEditor.InsertTemplate) = kotlinx.serialization.json.buildJsonObject {
        put("title", message.title)
        put("markdown", message.markdown)
        putJsonArray("tags") { message.tags.forEach { add(JsonPrimitive(it)) } }
        put("properties", message.properties)
    }

    private fun typeOf(message: ComposerToEditor) = when (message) {
        is ComposerToEditor.InsertTemplate -> "insertTemplate"
        is ComposerToEditor.FolderTemplate -> "folderTemplate"
        is ComposerToEditor.TemplateAnswers -> "templateAnswers"
        is ComposerToEditor.Extract -> "extract"
        is ComposerToEditor.ExtractTo -> "extractTo"
        is ComposerToEditor.Outgoing -> "outgoing"
        is ComposerToEditor.LinkMention -> "linkMention"
        is ComposerToEditor.CreateLinked -> "createLinked"
    }

    private fun typeOf(message: ComposerFromEditor) = when (message) {
        is ComposerFromEditor.PickTemplate -> "pickTemplate"
        is ComposerFromEditor.TemplateQuestions -> "templateQuestions"
        is ComposerFromEditor.TemplateWanted -> "templateWanted"
        is ComposerFromEditor.ExtractAsk -> "extract"
        is ComposerFromEditor.Extracted -> "extracted"
        is ComposerFromEditor.Outgoing -> "outgoing"
    }

    private fun JsonObject.flag(key: String): Boolean? =
        (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

    /** A whole number, never negative. */
    private fun JsonObject.whole(key: String): Int? =
        (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull?.takeIf { it >= 0 }
}
