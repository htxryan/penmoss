package app.penmoss.ui.common

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * A column that fills its place, for a list inside it that takes the room left (`weight(1f)`) and
 * scrolls by itself. In a place shorter than [min] (a phone on its side, the keyboard up) it is
 * [min] tall and scrolls as a whole, so the list never shrinks to nothing (A2058).
 */
@Composable
fun FillOrScroll(
    min: Dp,
    modifier: Modifier = Modifier,
    padding: PaddingValues = PaddingValues(0.dp),
    verticalArrangement: Arrangement.Vertical = Arrangement.Top,
    content: @Composable ColumnScope.() -> Unit,
) {
    BoxWithConstraints(modifier) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).fillMaxWidth().height(maxOf(maxHeight, min)).padding(padding),
            verticalArrangement = verticalArrangement,
            content = content,
        )
    }
}
