package app.penmoss.ui.trash

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.penmoss.NotebookGraph
import app.penmoss.analytics.trackedClick
import app.penmoss.data.NoteStore
import app.penmoss.ui.common.Said
import app.penmoss.ui.common.SnackbarTone
import app.penmoss.ui.common.TextButton
import app.penmoss.ui.common.roles
import app.penmoss.ui.settings.SettingsIcons
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Says the open note, base or plugin's page ([what]) is in Trash, where a link, Back or another
 * device can leave one open, with Restore, which puts it back in its folder: the Mac's notice
 * (A2038). Nothing while it isn't there.
 */
@Composable
internal fun InTrashNotice(graph: NotebookGraph, id: String, what: String, say: (Said) -> Unit) {
    val inTrash by remember(graph, id) {
        graph.store.editor.observeNote(id).map { it != null && it.deleted && !it.gone }.distinctUntilChanged()
    }.collectAsStateWithLifecycle(false)
    if (inTrash) {
        InTrashRow(what) {
            // Outlives the screen, as the move to Trash does.
            graph.device.scope.launch { say(restoreHere(graph.store, id, what) { graph.sync.requestSync() }) }
        }
    }
}

/** Takes the open item out of Trash on this phone, sent with the next pass; returns what to say. */
internal suspend fun restoreHere(store: NoteStore, id: String, what: String, requestSync: () -> Unit): Said =
    if (store.trash.restoreFromTrash(id) == NoteStore.Restore.NOT_IN_TRASH) {
        Said("This $what isn’t in Trash any more.", SnackbarTone.Info)
    } else {
        requestSync()
        Said("Restored from Trash", SnackbarTone.Done)
    }

@Composable
internal fun InTrashRow(what: String, onRestore: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.fillMaxWidth().testTag("inTrash")) {
        Row(
            Modifier.padding(start = 16.dp, end = 8.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(SettingsIcons.Trash, contentDescription = null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSecondaryContainer)
            Text(
                "This $what is in Trash.",
                Modifier.weight(1f),
                style = MaterialTheme.roles.body,
                color = MaterialTheme.colorScheme.onSecondaryContainer,
            )
            TextButton(onClick = trackedClick("trash.restore", onRestore), modifier = Modifier.testTag("inTrashRestore")) { Text("Restore") }
        }
    }
}
