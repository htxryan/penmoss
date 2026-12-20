package app.penmoss.ui.common

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp
import app.penmoss.engine.api.PluginsSummary
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The icons a plugin's kind shows (PEN-296): each of `KIND_ICONS`, drawn from the web's own
 * paths (`KindIconsCore.kt`, generated), so a page has the same icon on the phone as on the Mac.
 */
object KindIcons {
    private val built = HashMap<String, ImageVector>()

    /** The icon named [icon], or a note's when there is none of that name. */
    fun of(icon: String): ImageVector = synchronized(built) {
        built.getOrPut(icon) { build(icon, KIND_ICON_SHAPES[icon] ?: KIND_ICON_SHAPES.getValue("file")) }
    }

    private fun build(name: String, shapes: List<KindShape>): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
            for (shape in shapes) {
                if (shape.filled) {
                    addPath(pathData = addPathNodes(shape.path), fill = SolidColor(Color.Black))
                } else {
                    addPath(
                        pathData = addPathNodes(shape.path),
                        stroke = SolidColor(Color.Black),
                        strokeLineWidth = shape.strokeWidth,
                        strokeLineCap = StrokeCap.Round,
                        strokeLineJoin = StrokeJoin.Round,
                    )
                }
            }
        }.build()
}

/** How a plugin's kind shows: its name (Page), its icon, its plugin's name and id. */
data class KindLook(
    val name: String,
    val icon: String,
    val pluginId: String,
    val pluginName: String,
    val extension: String? = null,
    val newTitle: String? = null,
)

/**
 * The kinds the phone knows how to show: the shipped plugins' from the start, and each notebook
 * plugin's once its notebook's plugins were read. A kind no plugin here names shows with a
 * name from its id and a note's icon, as on the Mac (`PluginRegistry.kind`).
 */
object PluginKinds {
    private val known = MutableStateFlow(
        SHIPPED_KINDS.mapValues { (_, kind) ->
            KindLook(kind.name, kind.icon, kind.pluginId, kind.pluginName, kind.extension, kind.newTitle)
        },
    )

    val looks: StateFlow<Map<String, KindLook>> = known.asStateFlow()

    /** [kind]'s look, or the fallback from its id (`com.gone/mind-map` → Mind Map, from com.gone). */
    fun look(kind: String, looks: Map<String, KindLook> = known.value): KindLook = looks[kind] ?: run {
        val plugin = kind.substringBefore('/')
        val name = kind.substringAfter('/').split('-').joinToString(" ") { part -> part.replaceFirstChar(Char::uppercase) }
        KindLook(name, "file", plugin, plugin)
    }

    /** Learns a notebook's plugins' kinds. */
    fun learn(summary: PluginsSummary) {
        val more = summary.plugins.flatMap { plugin ->
            plugin.kinds.map { kind ->
                kind.kind to KindLook(kind.name, kind.icon, plugin.id, plugin.name, kind.extension, kind.newTitle)
            }
        }
        if (more.isEmpty()) return
        known.value = known.value + more
    }
}
