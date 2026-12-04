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
import androidx.compose.material.icons.filled.Edit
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
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.trackedToggle
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseFormulaCheck
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.SheetAction
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.Toggle
import app.penmoss.ui.common.roles
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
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
        TipIconButton(Icons.Default.Edit, "Rename $label", onClick = trackedClick("base.properties.rename", onRename))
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
                        ) { setting("penmossNoneLane", if (it) null else false) }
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
            }
        }
    }
}
