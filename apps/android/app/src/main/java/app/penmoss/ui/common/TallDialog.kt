package app.penmoss.ui.common

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

/** Shorter than this, a [TallDialog] takes the whole of its window. */
private val WHOLE_BELOW = 480.dp

/** The least a [TallDialog] needs, at the usual text size: its title, a field and some of its list. */
private val TALL_MIN = 320.dp

/**
 * A dialog most of the window tall, with something inside that takes the room left and scrolls:
 * the icon and symbol pickers' grids, the open source notices. It stands above the keyboard, so
 * the last row can be reached, and in a short window it scrolls as a whole (A2058). The caller
 * tracks it by name (`rememberTrackedDialog`).
 */
@Composable
fun TallDialog(onDismiss: () -> Unit, tag: String, content: @Composable ColumnScope.() -> Unit) {
    // untracked: each caller tracks its own dialog by name
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(
            Modifier
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .heightIn(min = WHOLE_BELOW)
                .fillMaxWidth()
                .fillMaxHeight(0.85f)
                .padding(horizontal = 12.dp)
                .testTag(tag),
            shape = RectangleShape,
            color = MaterialTheme.colorScheme.surface,
        ) {
            FillOrScroll(TALL_MIN * LocalDensity.current.fontScale, padding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
        }
    }
}
