package app.penmoss.ui.bases

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.tracked
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseFormulaCheck
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.ui.common.KindIcons
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.Toggle
import app.penmoss.ui.common.roles
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.buildJsonObject

/**
 * Properties (B4): every property the view can show, the shown ones first in order (moved up),
 * each with its kind and its display name, and Add Formula, checked as it is typed with what it
 * gives on the first row.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PropertiesSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseProperties")
    var adding by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<String?>(null) }
    val order = view.order.ifEmpty { listOf("file.name") }
    val same = { a: String, b: String -> a == b || noteProperty(a) == noteProperty(b) && noteProperty(a) != null }
    val shown = order.mapNotNull { id -> reply.property(id) }
    val hidden = reply.properties.filter { p -> order.none { same(it, p.id) } }
    val save = { next: List<String> -> state.change(BaseChanges.setView(view.id, "order", BaseChanges.strings(next))) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Properties", tracked.done(onDismiss))
        SheetBody("basePropertiesSheet") {
            shown.forEachIndexed { index, property ->
                val id = order[index]
                PropertyRow(property.label, property.sourceName, shown = true, onShow = { save(order.filterIndexed { i, _ -> i != index }) }, onRename = { renaming = property.id }) {
                    if (index > 0) {
                        TipIconButton(
                            Icons.Default.KeyboardArrowUp,
                            "Move ${property.label}, ${index + 1} of ${shown.size}",
                            onClick = trackedClick("base.properties.move") { save(order.toMutableList().apply { add(index - 1, removeAt(index)) }) },
                            modifier = Modifier.testTag("basePropertyUp-$id"),
                        )
                    }
                }
            }
            if (hidden.isNotEmpty()) {
                SheetLabel("Not Shown")
                for (property in hidden) {
                    PropertyRow(property.label, property.sourceName, shown = false, onShow = { save(order + property.id) }, onRename = { renaming = property.id }) {}
                }
            }
            HorizontalDivider()
            if (adding) {
                FormulaForm(state, reply, onCancel = { adding = false }) { name, expression ->
                    adding = false
                    state.change(BaseChanges.setFormula(name, expression))
                    state.change(BaseChanges.setView(view.id, "order", BaseChanges.strings(order + "formula.$name")), done = "Added the formula “$name” as a column.")
                }
            } else {
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = trackedClick("base.properties.add-formula") { adding = true }, modifier = Modifier.testTag("baseAddFormula")) { Text("Add Formula…") }
                    Spacer(Modifier.weight(1f))
                    Text("Shown in this view", style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(end = 12.dp))
                }
            }
        }
    }
    renaming?.let { id ->
        val property = reply.property(id) ?: return@let
        RenameDialog("Display Name of ${property.label}", property.label, onDismiss = { renaming = null }, problem = { null }) {
            state.change(BaseChanges.setDisplayName(property.id, it.ifBlank { null }))
        }
    }
}

@Composable
private fun PropertyRow(label: String, kind: String, shown: Boolean, onShow: () -> Unit, onRename: () -> Unit, trailing: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 12.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier
                .weight(1f)
                .toggleable(value = shown, role = Role.Checkbox, onValueChange = trackedToggle("base.properties.show") { onShow() })
                .testTag("baseProperty-$label"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(checked = shown, onCheckedChange = null)
            Column(Modifier.padding(start = 8.dp)) {
                Text(label, style = MaterialTheme.roles.rowLabel)
                Text(kind, style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        TipIconButton(KindIcons.of("pencil"), "Rename $label", onClick = trackedClick("base.properties.rename", onRename))
        trailing()
    }
}

/** Add Formula…: a name and a formula, checked as they are typed, with a sample from the first row. */
@Composable
private fun FormulaForm(state: BaseScreenState, reply: BaseScreenReply, onCancel: () -> Unit, onSave: (String, String) -> Unit) {
    var name by remember { mutableStateOf("") }
    var expression by remember { mutableStateOf("") }
    var check by remember { mutableStateOf(BaseFormulaCheck(false, "Give the formula a name, such as age.")) }
    LaunchedEffect(name, expression, reply.view.id) {
        delay(200)
        state.checkFormula(name, expression)?.let { check = it }
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = name,
            onValueChange = { name = it.trim() },
            label = { Text("Name") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
            modifier = Modifier.fillMaxWidth().testTag("baseFormulaName").semantics { contentDescription = "Formula Name" }
                .typedLength("baseProperties", "name", name),
        )
        OutlinedTextField(
            value = expression,
            onValueChange = { expression = it },
            label = { Text("Formula") },
            textStyle = MaterialTheme.roles.code.copy(fontFamily = FontFamily.Monospace),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
            modifier = Modifier.fillMaxWidth().testTag("baseFormulaExpression").semantics { contentDescription = "Formula" }
                .typedLength("baseProperties", "other", expression),
        )
        Text(
            check.message,
            Modifier.testTag("baseFormulaCheck"),
            style = MaterialTheme.roles.help,
            color = if (!check.ok && expression.isNotBlank() && check.message.startsWith("Can’t")) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = trackedClick("base.formula.cancel", onCancel)) { Text("Cancel") }
            TextButton(
                onClick = trackedClick("base.formula.save") { if (check.ok) onSave(name.trim(), expression.trim()) },
                enabled = check.ok,
                modifier = Modifier.testTag("baseFormulaSave"),
            ) { Text("Add Formula") }
        }
    }
}

/**
 * View Settings…: a Table's row height and summary row; a Board's lanes, their width and the None
 * lane; Cards' picture, its fit and shape, and the card size. As the Mac's, in the file's keys.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ViewSettingsSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseViewSettings")
    val setting = { key: String, value: Any? ->
        state.change(
            BaseChanges.setSetting(
                view.id,
                key,
                when (value) {
                    null -> JsonNull
                    is String -> JsonPrimitive(value)
                    is Number -> JsonPrimitive(value)
                    is Boolean -> JsonPrimitive(value)
                    else -> JsonNull
                },
            ),
        )
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("${view.name} Settings", tracked.done(onDismiss))
        SheetBody("baseViewSettingsSheet") {
            when (view.type) {
                "table" -> {
                    SheetLabel("Row Height")
                    Segments(listOf("small" to "Short", "medium" to "Medium", "tall" to "Tall"), view.setting("rowHeight") ?: "small", "base.view.row-height", "baseRowHeight") {
                        setting("rowHeight", if (it == "small") null else it)
                    }
                    Toggle(
                        label = "Summary Row",
                        supporting = null,
                        on = !view.isOff("penmossSummaryRow"),
                        enabled = true,
                        tag = "baseSummaryRow",
                        event = "base.view.summary-row",
                        modifier = Modifier.padding(horizontal = 8.dp),
                    ) { setting("penmossSummaryRow", if (it) null else false) }
                }
                "kanban" -> {
                    SheetLabel("Lanes From")
                    val lanes = { property: String? ->
                        state.change(
                            BaseChanges.setView(
                                view.id,
                                "groupBy",
                                property?.let {
                                    buildJsonObject {
                                        put("property", JsonPrimitive(it))
                                        put("direction", JsonPrimitive("ASC"))
                                    }
                                } ?: JsonNull,
                            ),
                        )
                        if (view.groupOrder != null) state.change(BaseChanges.setView(view.id, "groupOrder", JsonNull))
                    }
                    SheetAction("None", "baseLanesFrom-none", "base.view.lanes-from", { lanes(null) }, checked = view.groupBy == null)
                    for (property in reply.properties.filter { it.id != "file.name" }) {
                        SheetAction(property.label, "baseLanesFrom-${property.id}", "base.view.lanes-from", { lanes(property.id) }, checked = view.groupBy?.property == property.id)
                    }
                    SheetHelp("Moving a card sets this property.")
                    SheetLabel("Lane Width")
                    Segments(listOf("narrow" to "Narrow", "medium" to "Medium", "wide" to "Wide"), view.setting("penmossLaneWidth") ?: "medium", "base.view.lane-width", "baseLaneWidth") {
                        setting("penmossLaneWidth", if (it == "medium") null else it)
                    }
                    if (view.groupBy != null) {
                        Toggle(
                            label = "Show the No ${laneProperty(reply)} Lane",
                            supporting = null,
                            on = !view.isOff("penmossNoneLane"),
                            enabled = true,
                            tag = "baseNoneLane",
                            event = "base.view.none-lane",
                            modifier = Modifier.padding(horizontal = 8.dp),
                        ) { setting("penmossNoneLane", if (it) null else false) }
                    }
                }
                "list" -> {
                    SheetLabel("Markers")
                    Segments(listOf("bullet" to "Bullets", "number" to "Numbers", "none" to "None"), listMarkersOf(view), "base.view.markers", "baseMarkers") {
                        setting("markers", if (it == "bullet") null else it)
                    }
                    Toggle(
                        label = "Indent Properties",
                        supporting = null,
                        on = indentsProperties(view),
                        enabled = true,
                        tag = "baseIndentProperties",
                        event = "base.view.indent",
                        modifier = Modifier.padding(horizontal = 8.dp),
                    ) { setting("indentProperties", if (it) true else null) }
                    if (!indentsProperties(view)) {
                        SheetLabel("Separator")
                        var separator by remember(view.id) { mutableStateOf(listSeparatorOf(view)) }
                        // Saved 0.4 s after the last change, as the filter's text is.
                        LaunchedEffect(separator) {
                            if (separator == listSeparatorOf(view)) return@LaunchedEffect
                            delay(400)
                            setting("separator", if (separator == DEFAULT_LIST_SEPARATOR) null else separator)
                        }
                        OutlinedTextField(
                            value = separator,
                            onValueChange = { separator = it.replace("\n", "").take(8) },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag("baseSeparator").tracked("base.view.separator").typedLength("baseViewSettings", "separator", separator),
                        )
                    }
                }
                "cards" -> {
                    val source = pictureSourceOf(view)
                    SheetLabel("Picture")
                    SheetAction("None", "basePicture-none", "base.view.picture", {
                        setting("penmossImage", null)
                        setting("image", null)
                    }, checked = source == "none")
                    SheetAction("The Note’s First Picture", "basePicture-first", "base.view.picture", {
                        setting("image", null)
                        setting("penmossImage", "first-picture")
                    }, checked = source == "first")
                    for (property in reply.properties.filter { it.source != "file" }) {
                        SheetAction("Property: ${property.label}", "basePicture-${property.id}", "base.view.picture", {
                            setting("penmossImage", null)
                            setting("image", property.id)
                        }, checked = source == property.id)
                    }
                    SheetLabel("Fit")
                    Segments(listOf("cover" to "Cover", "contain" to "Contain"), view.setting("imageFit") ?: "cover", "base.view.fit", "baseFit") {
                        setting("imageFit", if (it == "cover") null else it)
                    }
                    SheetLabel("Picture Shape")
                    Segments(listOf("portrait" to "Portrait (2:3)", "square" to "Square", "landscape" to "Landscape (3:2)"), pictureShapeOf(view), "base.view.shape", "baseShape") {
                        setting("imageAspectRatio", when (it) { "square" -> 1; "landscape" -> 0.67; else -> null })
                    }
                    SheetLabel("Card Size")
                    Segments(listOf("small" to "Small", "medium" to "Medium", "large" to "Large"), cardSizeOf(view), "base.view.card-size", "baseCardSize") {
                        setting("cardSize", when (it) { "small" -> 160; "large" -> 260; else -> null })
                    }
                }
                // A plugin's layout (PEN-376): its options, each drawn with the app's own controls.
                else -> state.layouts[view.type]?.let { choice -> LayoutOptions(choice.layout.options, view, reply, setting) }
            }
        }
    }
}

/**
 * A plugin layout's View Settings (PEN-376): each option its manifest names, in the view's own
 * key: a property picker, a number, a text, a switch or a choice, as the Mac's rows are.
 */
@Composable
private fun LayoutOptions(options: List<JsonObject>, view: BaseViewSpec, reply: BaseScreenReply, setting: (String, Any?) -> Unit) {
    if (options.isEmpty()) {
        SheetHelp("This layout has no settings.")
        return
    }
    for (option in options) {
        val key = option.text("key") ?: continue
        val label = option.text("label") ?: key
        val tag = "baseLayoutOption-$key"
        when (option.text("type")) {
            "property" -> {
                SheetLabel(label)
                val chosen = view.setting(key)
                SheetAction("None", "$tag-none", "base.view.layout-option", { setting(key, null) }, checked = chosen == null)
                for (property in reply.properties.filter { it.id != "file.name" }) {
                    SheetAction(property.label, "$tag-${property.id}", "base.view.layout-option", { setting(key, property.id) }, checked = chosen == property.id)
                }
            }
            "number" -> {
                SheetLabel(label)
                val min = option.number("min") ?: 0.0
                val max = option.number("max") ?: 100.0
                val default = option.number("default")
                var text by remember(view.id, key) { mutableStateOf(numberText(view.number(key) ?: default ?: min)) }
                // Saved 0.4 s after the last change, as the separator is.
                LaunchedEffect(text) {
                    val value = text.toDoubleOrNull()?.coerceIn(min, max) ?: return@LaunchedEffect
                    if (value == (view.number(key) ?: default ?: min)) return@LaunchedEffect
                    delay(400)
                    setting(key, if (value == default) null else if (value % 1.0 == 0.0) value.toLong() else value)
                }
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it.filter { c -> c.isDigit() || c == '.' || c == '-' }.take(12) },
                    singleLine = true,
                    supportingText = { Text("${numberText(min)} to ${numberText(max)}") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag(tag).tracked("base.view.layout-option").typedLength("baseViewSettings", key, text),
                )
            }
            "text" -> {
                SheetLabel(label)
                var text by remember(view.id, key) { mutableStateOf(view.setting(key).orEmpty()) }
                LaunchedEffect(text) {
                    if (text == view.setting(key).orEmpty()) return@LaunchedEffect
                    delay(400)
                    setting(key, text.ifEmpty { null })
                }
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it.replace("\n", "").take(200) },
                    singleLine = true,
                    placeholder = option.text("placeholder")?.let { hint -> { Text(hint) } },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).testTag(tag).tracked("base.view.layout-option").typedLength("baseViewSettings", key, text),
                )
            }
            "toggle" -> {
                val default = (option["default"] as? JsonPrimitive)?.booleanOrNull ?: false
                val on = (view.settings[key] as? JsonPrimitive)?.booleanOrNull ?: default
                Toggle(label = label, supporting = null, on = on, enabled = true, tag = tag, event = "base.view.layout-option") {
                    setting(key, if (it == default) null else it)
                }
            }
            "choice" -> {
                val choices = (option["choices"] as? JsonArray).orEmpty().mapNotNull { each ->
                    val item = each as? JsonObject ?: return@mapNotNull null
                    (item.text("value") ?: return@mapNotNull null) to (item.text("label") ?: return@mapNotNull null)
                }
                if (choices.isEmpty()) continue
                val default = option.text("default") ?: choices.first().first
                val shown = view.setting(key)?.takeIf { value -> choices.any { it.first == value } } ?: default
                SheetLabel(label)
                Segments(choices, shown, "base.view.layout-option", tag) { setting(key, if (it == default) null else it) }
            }
        }
    }
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.number(key: String): Double? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull

/** A number as a field shows it: no `.0` on a whole one. */
private fun numberText(value: Double): String = if (value % 1.0 == 0.0) value.toLong().toString() else value.toString()
