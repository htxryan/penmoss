package app.penmoss.ui.bases

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.analytics.typedLength
import app.penmoss.engine.api.BaseChanges
import app.penmoss.engine.api.BaseScreenReply
import app.penmoss.engine.api.BaseViewSpec
import app.penmoss.engine.api.FilterNode
import app.penmoss.ui.common.DropdownMenu
import app.penmoss.ui.common.OutlinedTextField
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.TipIconButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.common.typedNumber
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

private val MODES = listOf(
    "all" to "All of the Following Are True",
    "any" to "Any of the Following Are True",
    "none" to "None of the Following Are True",
)

private val LIST_OPS = setOf("hasAny", "hasAll", "hasNone")

/** The kind of condition a property takes (text, number, date, select, list, checkbox, folder…). */
private fun kindOf(reply: BaseScreenReply, property: String): String = reply.property(property)?.kind ?: "text"

/** A new condition on [property]: its kind's first operator and an empty value, as core's `newCondition`. */
internal fun newCondition(reply: BaseScreenReply, property: String): FilterNode {
    val op = reply.operators[kindOf(reply, property)]?.firstOrNull()
    return FilterNode.condition(property, op?.op ?: "is", emptyValueFor(op?.op ?: "is", op?.takesValue ?: true))
}

/** The value a condition holds after its operator changes to [op], as core's `emptyValueFor`. */
internal fun emptyValueFor(op: String, takesValue: Boolean): JsonElement = when {
    !takesValue -> JsonNull
    op in LIST_OPS -> JsonArray(emptyList())
    else -> JsonPrimitive("")
}

/** The places of a column's own conditions in the view's tree (only an All tree has them), as core's `columnConditions`. */
internal fun columnConditions(tree: FilterNode, property: String): List<Int> {
    if (tree.mode != "all") return emptyList()
    val bare = { id: String -> id.removePrefix("note.") }
    return tree.items.orEmpty().mapIndexedNotNull { index, item ->
        index.takeIf { item.kind == "condition" && bare(item.property.orEmpty()) == bare(property) }
    }
}

/** The tree with [condition] added for its column, as core's `addColumnCondition`. */
internal fun addColumnCondition(tree: FilterNode, condition: FilterNode): FilterNode =
    if (tree.mode == "all") tree.copy(items = tree.items.orEmpty() + condition) else FilterNode.group("all", listOf(tree, condition))

/**
 * A tree edited here and saved a moment after the last change, so typing a value doesn't write
 * the `.base` file on every key, or at once when the sheet closes sooner; it follows the file
 * again when the sheet's scope changes.
 */
@Composable
private fun rememberDraftTree(state: BaseScreenState, view: BaseViewSpec, scope: String, saved: FilterNode): Pair<FilterNode, (FilterNode) -> Unit> {
    var draft by remember(scope, view.id) { mutableStateOf(saved) }
    var dirty by remember(scope, view.id) { mutableStateOf(false) }
    LaunchedEffect(draft, dirty) {
        if (!dirty) return@LaunchedEffect
        delay(TYPED_SAVE_MS)
        dirty = false
        state.change(BaseChanges.setFilter(scope, view.id, draft))
    }
    val unsaved by rememberUpdatedState(draft.takeIf { dirty })
    DisposableEffect(scope, view.id) {
        onDispose { unsaved?.let { state.change(BaseChanges.setFilter(scope, view.id, it)) } }
    }
    return draft to { next: FilterNode ->
        draft = next
        dirty = true
    }
}

/**
 * Filter (B8): the view's own filter as groups of conditions, each group All, Any or None of the
 * Following Are True, and Edit as Formula for the whole of it. The base's filter, for every view,
 * is in Base Settings (PEN-311 item 16).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun FilterSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseFilter")
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Filter", tracked.done(onDismiss))
        SheetBody("baseFilterSheet") {
            FilterEditor(state, reply, view, "view")
        }
    }
}

/** A filter's builder, Edit as Formula and its count: the view's ([scope] `view`) or the base's (`all`). */
@Composable
internal fun FilterEditor(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, scope: String) {
    val saved = if (scope == "view") reply.filters.view else reply.filters.all
    val (tree, save) = rememberDraftTree(state, view, scope, saved)
    var formula by remember(scope) { mutableStateOf<String?>(null) }
    Column(Modifier.padding(horizontal = 16.dp)) {
        GroupEditor(reply, tree, depth = 0, onChange = save, onRemove = null)
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        TextButton(
            onClick = trackedClick("base.filter.edit-formula") { formula = if (formula == null) (if (scope == "view") reply.filters.viewText else reply.filters.allText) else null },
            modifier = Modifier.testTag("baseFilterEditFormula"),
        ) { Text("Edit as Formula") }
        Spacer(Modifier.weight(1f))
        Text(if (reply.total == 1) "1 note matches" else "${reply.total} notes match", style = MaterialTheme.roles.meta, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(end = 12.dp).testTag("baseFilterCount"))
    }
    formula?.let { text ->
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = text,
                onValueChange = { formula = it },
                label = { Text("Filter as a Formula") },
                textStyle = MaterialTheme.roles.code,
                minLines = 3,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
                modifier = Modifier.fillMaxWidth().testTag("baseFilterFormula").typedLength("baseFilter", "other", text),
            )
            SheetHelp("One expression for the whole filter. Apply turns it back into conditions where it can.")
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(
                    onClick = trackedClick("base.filter.formula-apply") {
                        state.change(BaseChanges.setFilterText(scope, view.id, text.trim()))
                        formula = null
                    },
                    modifier = Modifier.testTag("baseFilterApply"),
                ) { Text("Apply") }
            }
        }
    }
}

/** A group: its rule, its items (conditions, formula rows, groups), and Add Condition and Add Group. */
@Composable
private fun GroupEditor(reply: BaseScreenReply, group: FilterNode, depth: Int, onChange: (FilterNode) -> Unit, onRemove: (() -> Unit)?) {
    val items = group.items.orEmpty()
    val set = { index: Int, next: FilterNode? ->
        onChange(group.copy(items = if (next == null) items.filterIndexed { i, _ -> i != index } else items.mapIndexed { i, item -> if (i == index) next else item }))
    }
    val start = reply.properties.firstOrNull()?.id ?: "file.name"
    Surface(
        shape = RectangleShape,
        border = if (depth > 0) BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant) else null,
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp).testTag("baseFilterGroup-$depth"),
    ) {
        Column(Modifier.padding(if (depth > 0) 8.dp else 0.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                ChoiceMenu(MODES, group.mode ?: "all", "base.filter.mode", "baseFilterMode-$depth", Modifier.weight(1f)) { onChange(group.copy(mode = it)) }
                if (onRemove != null) {
                    TipIconButton(Icons.Default.Close, "Remove Group", onClick = trackedClick("base.filter.remove-group", onRemove))
                }
            }
            items.forEachIndexed { index, item ->
                when (item.kind) {
                    "group" -> GroupEditor(reply, item, depth + 1, onChange = { set(index, it) }, onRemove = { set(index, null) })
                    "formula" -> FormulaRow(item.text.orEmpty(), onChange = { set(index, item.copy(text = it)) }, onRemove = { set(index, null) })
                    else -> ConditionRow(reply, item, fixedProperty = false, typed = "baseFilter", onChange = { set(index, it) }, onRemove = { set(index, null) })
                }
            }
            if (items.isEmpty()) {
                Text("No conditions: every note in the base shows.", Modifier.padding(horizontal = 12.dp, vertical = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row {
                TextButton(
                    onClick = trackedClick("base.filter.add-condition") { onChange(group.copy(items = items + newCondition(reply, start))) },
                    modifier = Modifier.testTag("baseFilterAddCondition-$depth"),
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, Modifier.size(18.dp))
                    Text("Add Condition")
                }
                if (depth < 2) {
                    TextButton(
                        onClick = trackedClick("base.filter.add-group") { onChange(group.copy(items = items + FilterNode.group("all", listOf(newCondition(reply, start))))) },
                        modifier = Modifier.testTag("baseFilterAddGroup-$depth"),
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, Modifier.size(18.dp))
                        Text("Add Group")
                    }
                }
            }
        }
    }
}

/** A condition: its property (unless the column fixes it), its operator, its value, and Remove Condition. */
@Composable
private fun ConditionRow(reply: BaseScreenReply, condition: FilterNode, fixedProperty: Boolean, typed: String, onChange: (FilterNode) -> Unit, onRemove: () -> Unit) {
    val property = condition.property.orEmpty()
    val operators = reply.operators[kindOf(reply, property)].orEmpty()
    val op = operators.firstOrNull { it.op == condition.op }
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp).testTag("baseFilterCondition")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (!fixedProperty) {
                val choices = reply.properties.map { it.id to it.label }.let { known ->
                    if (known.none { it.first == property || it.first == noteProperty(property) }) listOf(property to property) + known else known
                }
                ChoiceMenu(choices, reply.property(property)?.id ?: property, "base.filter.property", "baseFilterProperty", Modifier.weight(1f)) { onChange(newCondition(reply, it)) }
            }
            ChoiceMenu(
                operators.map { it.op to it.label }.ifEmpty { listOf(condition.op.orEmpty() to condition.op.orEmpty()) },
                condition.op,
                "base.filter.operator",
                "baseFilterOperator",
                Modifier.weight(1f),
            ) { next ->
                val nextOp = operators.firstOrNull { it.op == next }
                val keep = nextOp?.takesValue == true && op?.takesValue == true && (next in LIST_OPS) == (condition.op in LIST_OPS)
                onChange(condition.copy(op = next, value = if (keep) condition.value else emptyValueFor(next, nextOp?.takesValue ?: true)))
            }
            TipIconButton(Icons.Default.Close, "Remove Condition", onClick = trackedClick("base.filter.remove-condition", onRemove))
        }
        if (op?.takesValue != false) ValueControl(reply, condition, typed) { onChange(condition.copy(value = it)) }
    }
}

/** A condition's value: a folder or an option picked, else typed (a list as `a, b`, a number as a number). */
@Composable
private fun ValueControl(reply: BaseScreenReply, condition: FilterNode, typed: String, onChange: (JsonElement) -> Unit) {
    val property = condition.property.orEmpty()
    val kind = kindOf(reply, property)
    val list = condition.op in LIST_OPS
    val choices = when {
        kind == "folder" -> reply.folders.map { it.path }
        kind == "select" && !list -> choiceOptions(reply, property)?.map { it.value }.orEmpty()
        else -> emptyList()
    }
    if (choices.isNotEmpty()) {
        val current = displayText(condition.value)
        val all = (if (current.isNotEmpty() && current !in choices) listOf(current) else emptyList()) + choices
        ChoiceMenu(listOf("" to "Choose…") + all.map { it to it }, current, "base.filter.value", "baseFilterValue", Modifier.fillMaxWidth()) { onChange(JsonPrimitive(it)) }
        return
    }
    var draft by remember(condition.op, property) { mutableStateOf(displayText(condition.value)) }
    OutlinedTextField(
        value = draft,
        onValueChange = { text ->
            draft = text
            onChange(
                when {
                    list -> JsonArray(text.split(",").map { it.trim() }.filter { it.isNotEmpty() }.map(::JsonPrimitive))
                    kind == "number" -> typedNumber(text)?.let(::JsonPrimitive) ?: JsonPrimitive(text)
                    else -> JsonPrimitive(text)
                },
            )
        },
        singleLine = true,
        placeholder = when {
            list -> { { Text("Such as Fiction, Climate") } }
            kind == "date" -> { { Text("YYYY-MM-DD") } }
            else -> null
        },
        keyboardOptions = KeyboardOptions(keyboardType = if (kind == "number") KeyboardType.Decimal else KeyboardType.Text),
        modifier = Modifier.fillMaxWidth().testTag("baseFilterValueField").semantics { contentDescription = "Value" }
            .typedLength(typed, "other", draft),
    )
}

/** A formula row: an expression the builder can't show as a condition, edited as written. */
@Composable
private fun FormulaRow(text: String, onChange: (String) -> Unit, onRemove: () -> Unit) {
    var draft by remember(text) { mutableStateOf(text) }
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = draft,
            onValueChange = {
                draft = it
                onChange(it)
            },
            textStyle = MaterialTheme.roles.code,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
            modifier = Modifier.weight(1f).testTag("baseFilterFormulaRow").semantics { contentDescription = "Formula" }
                .typedLength("baseFilter", "other", draft),
        )
        TipIconButton(Icons.Default.Close, "Remove Formula", onClick = trackedClick("base.filter.remove-condition", onRemove))
    }
}

/** A choice from a short list, as a button naming the chosen one that opens a menu: each `value to label`. */
@Composable
internal fun ChoiceMenu(choices: List<Pair<String, String>>, selected: String?, event: String, tag: String, modifier: Modifier = Modifier, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val label = choices.firstOrNull { it.first == selected }?.second ?: "Choose…"
    Column(modifier) {
        TextButton(onClick = trackedClick(event) { open = !open }, modifier = Modifier.testTag(tag)) {
            Text(label, maxLines = 1, modifier = Modifier.weight(1f, fill = false))
            Icon(Icons.Default.ArrowDropDown, contentDescription = null)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for ((value, name) in choices) {
                DropdownMenuItem(
                    text = { Text(name) },
                    onClick = trackedClick(event) {
                        open = false
                        onPick(value)
                    },
                    modifier = Modifier.testTag("$tag-$value"),
                )
            }
        }
    }
}

/**
 * A column's filter (B8): that column's own conditions in the view's filter, Add Condition and
 * Clear. Groups and other columns' rules stay in Filter, under Options.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ColumnFilterSheet(state: BaseScreenState, reply: BaseScreenReply, view: BaseViewSpec, property: String, onDismiss: () -> Unit) {
    val tracked = rememberTrackedDialog("baseColumnFilter")
    val label = reply.columns.firstOrNull { it.id == property }?.label ?: reply.property(property)?.label ?: property
    val (tree, save) = rememberDraftTree(state, view, "view", reply.filters.view)
    val places = columnConditions(tree, property)
    val items = tree.items.orEmpty()
    val set = { index: Int, next: FilterNode? ->
        save(tree.copy(items = if (next == null) items.filterIndexed { i, _ -> i != index } else items.mapIndexed { i, item -> if (i == index) next else item }))
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetHead("Filter $label", tracked.done(onDismiss))
        SheetBody("baseColumnFilterSheet") {
            Column(Modifier.padding(horizontal = 16.dp)) {
                for (index in places) {
                    ConditionRow(reply, items[index], fixedProperty = true, typed = "baseColumnFilter", onChange = { set(index, it) }, onRemove = { set(index, null) })
                }
                if (places.isEmpty()) Text("No condition on $label yet.", Modifier.padding(horizontal = 8.dp, vertical = 8.dp), style = MaterialTheme.roles.help, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(Modifier.padding(horizontal = 12.dp)) {
                TextButton(
                    onClick = trackedClick("base.column.add-condition") { save(addColumnCondition(tree, newCondition(reply, property))) },
                    modifier = Modifier.testTag("baseColumnAddCondition"),
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, Modifier.size(18.dp))
                    Text("Add Condition")
                }
                if (places.isNotEmpty()) {
                    TextButton(
                        onClick = trackedClick("base.column.clear") { save(tree.copy(items = items.filterIndexed { i, _ -> i !in places })) },
                        modifier = Modifier.testTag("baseColumnClear"),
                    ) { Text("Clear") }
                }
            }
            SheetHelp("Only ${view.name} filters this way. Filter, under Options, holds rules for every view and groups of rules.")
        }
    }
}
