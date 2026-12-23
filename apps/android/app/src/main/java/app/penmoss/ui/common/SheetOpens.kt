package app.penmoss.ui.common

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay

/** How long a sheet waits for what it lists before it opens without it. */
internal const val SHEET_WAIT_MS = 500L

/**
 * Whether a bottom sheet should be on screen yet: once what it lists is [ready], or after
 * [SHEET_WAIT_MS], when it opens saying it's still reading. A sheet whose content grows while it
 * slides up can stop where the shorter one would have, with its last rows below the screen (PEN-429).
 */
@Composable
internal fun sheetOpens(ready: Boolean): Boolean {
    var waited by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(SHEET_WAIT_MS)
        waited = true
    }
    return ready || waited
}
