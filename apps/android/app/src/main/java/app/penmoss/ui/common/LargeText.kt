package app.penmoss.ui.common

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density

/** The most a label in a fixed width grows with the phone's text size: past this its end is cut off. */
private const val FIXED_WIDTH_SCALE = 1.25f

/**
 * Text that can't be given more room (a third of a segmented row, the period between its two
 * neighbours) grows with the phone's text size only as far as its words still fit, as Android's
 * own navigation bars do. Everything that can wrap or scroll keeps the full size.
 */
@Composable
fun FixedWidthText(content: @Composable () -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(FIXED_WIDTH_SCALE)), content = content)
}

/** The words of one answer in a segmented row, on one line. */
@Composable
fun SegmentLabel(text: String) = FixedWidthText { Text(text, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis) }
