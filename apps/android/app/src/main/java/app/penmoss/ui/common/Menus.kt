@file:Suppress("ForbiddenImport") // The one place Material's menu is imported: to give it an edge.

package app.penmoss.ui.common

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.PopupProperties
import androidx.compose.material3.DropdownMenu as MaterialDropdownMenu

/**
 * Material's menu on the theme's raised colour with a line around it, as the web's `.menu` is:
 * every menu in the app. Material's own colour is the sidebar's, which in the dark themes is
 * darker than the page, where a shadow doesn't show either: the menu had no edge.
 */
@Composable
fun DropdownMenu(
    expanded: Boolean,
    onDismissRequest: () -> Unit,
    modifier: Modifier = Modifier,
    properties: PopupProperties = PopupProperties(focusable = true),
    content: @Composable ColumnScope.() -> Unit,
) = MaterialDropdownMenu(
    expanded = expanded,
    onDismissRequest = onDismissRequest,
    modifier = modifier,
    properties = properties,
    containerColor = menuColour(),
    border = menuBorder(),
    content = content,
)

/** A menu's own colour: the theme's raised one. */
@Composable
internal fun menuColour(): Color = MaterialTheme.colorScheme.surfaceContainerHigh

/** The line around a menu. */
@Composable
internal fun menuBorder(): BorderStroke = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
