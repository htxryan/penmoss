package app.penmoss.ui.plugins

import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.penmoss.analytics.rememberTrackedDialog
import app.penmoss.analytics.trackedClick
import app.penmoss.ui.common.ConfirmDialog
import app.penmoss.ui.common.DialogButton
import app.penmoss.ui.common.PenmossDialog
import app.penmoss.ui.common.SQUARE
import app.penmoss.ui.common.SegmentLabel
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.counted
import app.penmoss.ui.common.roles
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

internal data class PageDataKeyEntry(val key: String, val shared: Boolean, val value: String)

internal data class PageDataRecordEntry(
    val id: String,
    val createdAt: String,
    val summary: String,
    val fields: Map<String, JsonElement>,
)

internal data class ParsedPageData(
    val keys: List<PageDataKeyEntry>,
    val collections: Map<String, List<PageDataRecordEntry>>,
    val rawJson: String,
    val bytes: Int,
) {
    val totalRecords: Int get() = collections.values.sumOf { it.size }
    val isEmpty: Boolean get() = keys.isEmpty() && totalRecords == 0
}

private enum class PageDataTab(val label: String) {
    Keys("Keys"),
    Collections("Collections"),
    Json("JSON"),
}

internal fun parsePageDataSnapshot(raw: String, bytes: Int): ParsedPageData {
    if (raw.isBlank()) return ParsedPageData(emptyList(), emptyMap(), "", 0)
    val root = runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull()
        ?: return ParsedPageData(emptyList(), emptyMap(), raw, bytes)
    val keys = buildList {
        (root["kv"] as? JsonObject)?.forEach { (k, v) ->
            add(PageDataKeyEntry(k, shared = false, value = v.toString()))
        }
        (root["shared"] as? JsonObject)?.forEach { (k, v) ->
            add(PageDataKeyEntry(k, shared = true, value = v.toString()))
        }
    }
    val collections = linkedMapOf<String, List<PageDataRecordEntry>>()
    (root["collections"] as? JsonObject)?.forEach { (name, arr) ->
        val list = (arr as? JsonArray)?.mapNotNull { el ->
            val obj = el as? JsonObject ?: return@mapNotNull null
            val id = (obj["id"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            val createdAt = (obj["createdAt"] as? JsonPrimitive)?.contentOrNull.orEmpty()
            val fields = obj.filterKeys { it != "id" && it != "createdAt" && it != "updatedAt" }
            val summary = fields.entries.joinToString(" · ") { (k, v) -> "$k: $v" }
            PageDataRecordEntry(id, createdAt, summary.ifBlank { createdAt }, obj)
        }.orEmpty()
        if (list.isNotEmpty()) collections[name] = list
    }
    return ParsedPageData(keys, collections, raw, bytes)
}

private fun formatBytes(bytes: Int): String = when {
    bytes < 1024 -> "$bytes B"
    bytes < 1024 * 1024 -> "%.1f KB".format(bytes / 1024.0)
    else -> "%.2f MB".format(bytes / (1024.0 * 1024.0))
}

internal fun recordsToCsv(records: List<PageDataRecordEntry>): String {
    if (records.isEmpty()) return ""
    val extra = records.flatMap { it.fields.keys }
        .filter { it != "id" && it != "createdAt" && it != "updatedAt" }
        .distinct()
        .sorted()
    val cols = listOf("id", "createdAt", "updatedAt") + extra
    fun cell(el: JsonElement?): String {
        if (el == null) return ""
        val text = (el as? JsonPrimitive)?.takeIf { it.isString }?.content ?: el.toString()
        return if (text.any { it == '"' || it == ',' || it == '\r' || it == '\n' }) {
            "\"${text.replace("\"", "\"\"")}\""
        } else {
            text
        }
    }
    val lines = buildList {
        add(cols.joinToString(","))
        for (rec in records) {
            add(cols.joinToString(",") { col -> cell(rec.fields[col]) })
        }
    }
    return lines.joinToString("\r\n") + "\r\n"
}

/**
 * Page Data… on Android (PEN-342 T5), matching Mac/Web's PageDataDialog.tsx: inspect saved keys
 * and collections live, delete individual entries, export JSON or CSV, and clear all data safely
 * with [ConfirmDialog].
 */
@Composable
internal fun PageDataDialog(
    title: String,
    snapshot: String,
    bytes: Int,
    onDeleteKey: (key: String, shared: Boolean) -> Unit,
    onDeleteRecord: (collection: String, id: String) -> Unit,
    onClear: () -> Unit,
    onDismiss: () -> Unit,
) {
    rememberTrackedDialog("pageData")
    val parsed = remember(snapshot, bytes) { parsePageDataSnapshot(snapshot, bytes) }
    var tab by remember { mutableStateOf(PageDataTab.Keys) }
    var selectedCollection by remember { mutableStateOf("") }
    var confirmClear by remember { mutableStateOf(false) }
    val context = LocalContext.current

    val collectionNames = parsed.collections.keys.toList()
    val activeCollection = if (selectedCollection in collectionNames) selectedCollection else collectionNames.firstOrNull().orEmpty()
    val activeRows = parsed.collections[activeCollection].orEmpty()

    val summary = if (parsed.isEmpty) {
        "0 Keys · 0 Collections · 0 B"
    } else {
        "${counted(parsed.keys.size, "Key", "Keys")} · ${counted(parsed.collections.size, "Collection", "Collections")} (${counted(parsed.totalRecords, "Record", "Records")}) · ${formatBytes(parsed.bytes)}"
    }

    fun shareText(subject: String, text: String, mime: String) {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_SUBJECT, subject)
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(intent, subject))
    }

    PenmossDialog(
        title = "Page Data",
        onDismiss = onDismiss,
        modifier = Modifier.testTag("pageDataDialog"),
        dismiss = {
            DialogButton(
                "Export JSON",
                event = "page.data.export",
                enabled = !parsed.isEmpty,
                onClick = { shareText("$title — JSON", parsed.rawJson, "application/json") },
                modifier = Modifier.testTag("pageDataExportJson"),
            )
        },
        confirm = {
            DialogButton(
                "Clear Data…",
                event = "page.data.clear",
                enabled = !parsed.isEmpty,
                destructive = true,
                onClick = { confirmClear = true },
                modifier = Modifier.testTag("pageDataClear"),
            )
        },
    ) {
        Column(Modifier.fillMaxWidth()) {
            Text(
                summary,
                Modifier.padding(bottom = 10.dp).testTag("pageDataSummary"),
                style = MaterialTheme.roles.meta,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (parsed.isEmpty) {
                Text(
                    "This page hasn’t saved any data yet.",
                    Modifier.padding(vertical = 8.dp).testTag("pageDataEmpty"),
                    style = MaterialTheme.roles.body,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
                    PageDataTab.entries.forEachIndexed { index, entry ->
                        SegmentedButton(
                            selected = tab == entry,
                            onClick = trackedClick("page.data.tab") { tab = entry },
                            shape = SegmentedButtonDefaults.itemShape(index, PageDataTab.entries.size, SQUARE),
                            icon = {},
                            modifier = Modifier.testTag("pageDataTab:${entry.name}"),
                        ) { SegmentLabel(entry.label) }
                    }
                }

                when (tab) {
                    PageDataTab.Keys -> {
                        if (parsed.keys.isEmpty()) {
                            Text(
                                "No keys saved.",
                                Modifier.padding(vertical = 8.dp).testTag("pageDataKeysEmpty"),
                                style = MaterialTheme.roles.meta,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 280.dp).testTag("pageDataKeys")) {
                                items(parsed.keys, key = { "${it.shared}:${it.key}" }) { entry ->
                                    Row(
                                        Modifier.fillMaxWidth().padding(vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Column(Modifier.weight(1f).padding(end = 8.dp)) {
                                            Text(
                                                if (entry.shared) "${entry.key} (Shared)" else entry.key,
                                                style = MaterialTheme.roles.rowLabel.copy(fontFamily = FontFamily.Monospace),
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            Text(
                                                entry.value,
                                                style = MaterialTheme.roles.meta.copy(fontFamily = FontFamily.Monospace),
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                        TextButton(
                                            onClick = trackedClick("page.data.delete-item") {
                                                onDeleteKey(entry.key, entry.shared)
                                            },
                                        ) { Text("Delete") }
                                    }
                                    HorizontalDivider()
                                }
                            }
                        }
                    }
                    PageDataTab.Collections -> {
                        if (activeRows.isEmpty()) {
                            Text(
                                "No collections saved.",
                                Modifier.padding(vertical = 8.dp).testTag("pageDataCollectionsEmpty"),
                                style = MaterialTheme.roles.meta,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            Row(
                                Modifier.fillMaxWidth().padding(bottom = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    "$activeCollection (${activeRows.size})",
                                    style = MaterialTheme.roles.rowLabel,
                                )
                                TextButton(
                                    onClick = trackedClick("page.data.export") {
                                        shareText("$title — $activeCollection.csv", recordsToCsv(activeRows), "text/csv")
                                    },
                                    modifier = Modifier.testTag("pageDataExportCsv"),
                                ) { Text("Export CSV") }
                            }
                            if (collectionNames.size > 1) {
                                LazyRow(
                                    Modifier.fillMaxWidth().padding(bottom = 6.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    items(collectionNames, key = { it }) { name ->
                                        val count = parsed.collections[name]?.size ?: 0
                                        FilterChip(
                                            selected = name == activeCollection,
                                            onClick = trackedClick("page.data.collection") { selectedCollection = name },
                                            label = { Text("$name ($count)") },
                                        )
                                    }
                                }
                            }
                            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 260.dp).testTag("pageDataRecords")) {
                                items(activeRows, key = { it.id }) { row ->
                                    Row(
                                        Modifier.fillMaxWidth().padding(vertical = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Column(Modifier.weight(1f).padding(end = 8.dp)) {
                                            Text(
                                                "$activeCollection / ${row.id}",
                                                style = MaterialTheme.roles.rowLabel.copy(fontFamily = FontFamily.Monospace),
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            Text(
                                                row.summary,
                                                style = MaterialTheme.roles.meta.copy(fontFamily = FontFamily.Monospace),
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 2,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                        TextButton(
                                            onClick = trackedClick("page.data.delete-item") {
                                                onDeleteRecord(activeCollection, row.id)
                                            },
                                        ) { Text("Delete") }
                                    }
                                    HorizontalDivider()
                                }
                            }
                        }
                    }
                    PageDataTab.Json -> {
                        Text(
                            parsed.rawJson,
                            Modifier.fillMaxWidth().heightIn(max = 280.dp).verticalScroll(rememberScrollState()).testTag("pageDataJson"),
                            style = MaterialTheme.roles.meta.copy(fontFamily = FontFamily.Monospace),
                        )
                    }
                }
            }
        }
    }

    if (confirmClear) {
        ConfirmDialog(
            title = "Clear Saved Data?",
            body = "This removes every saved key and record for ${title.ifBlank { "Untitled Page" }}. You can still restore an earlier copy from History.",
            confirmLabel = "Clear Data",
            confirmEvent = "page.data.clear-confirm",
            cancelEvent = "page.data.clear-cancel",
            destructive = true,
            dialog = "pageDataClear",
            onConfirm = {
                confirmClear = false
                onClear()
            },
            onDismiss = { confirmClear = false },
            confirmTag = "pageDataClearConfirm",
        )
    }
}
