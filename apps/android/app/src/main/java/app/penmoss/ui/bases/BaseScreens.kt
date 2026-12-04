package app.penmoss.ui.bases

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import app.penmoss.NotebookGraph
import app.penmoss.ui.common.BackButton
import app.penmoss.ui.common.Items

/**
 * A base's screen (PEN-27): its name in the bar. It opens from the same `note/{id}` route as a
 * note, so links, Recent and the back stack treat it as one; the table comes with its views.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BaseRoute(graph: NotebookGraph, id: String, onBack: () -> Unit) {
    val note by remember(id) { graph.store.editor.observeNote(id) }.collectAsState(initial = null)
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(Items.noteTitle(note?.title.orEmpty()), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { BackButton(onBack) },
            )
        },
        modifier = Modifier.testTag("baseScreen"),
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {}
    }
}
