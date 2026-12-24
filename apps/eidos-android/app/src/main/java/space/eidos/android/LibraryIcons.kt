package space.eidos.android

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/** The library uses the same rounded, 24-unit outline grid as the editor toolbar. */
internal object LibraryIcons {
    private fun outline(name: String, path: String, width: Float = 1.8f) =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
            addPath(
                pathData = PathParser().parsePathString(path).toNodes(),
                stroke = SolidColor(Color.Black),
                strokeLineWidth = width,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }.build()

    fun page(paths: List<String>): ImageVector =
        if (paths.isEmpty()) puzzle
        else runCatching { outline("PluginPage", paths.joinToString(" ")) }.getOrDefault(puzzle)

    val moon = outline("Moon", "M20.9 13A9 9 0 0 1 11 3A9 9 0 1 0 20.9 13Z")
    val cloudOff = outline("CloudOff", "M3 3L21 21 M6 6A7 7 0 0 0 8 19H19 M10 5.3A7 7 0 0 1 14.7 10H17.5A4.5 4.5 0 0 1 21.6 16.4", 1.55f)
    val syncCloud = outline("SyncCloud", "M8 19A7 7 0 1 1 14.7 10H17.5A4.5 4.5 0 0 1 17.5 19Z", 1.55f)
    val laptop = outline("Laptop", "M4 18V5H20V18 M2 19H22", 1.6f)
    val cloud = outline("Cloud", "M8 19A7 7 0 1 1 14.7 10H17.5A4.5 4.5 0 0 1 17.5 19Z")
    val languages = outline("Languages", "M2 5H14M8 2V5M12 5Q11 13 3 17M5 9L11 15M12 22L17 10L22 22M14 18H20")
    val history = outline("History", "M3 4V10H9M3 10A9 9 0 1 1 5 18M12 7V12L15 14")
    val next = outline("Next", "M9 6L15 12L9 18")
    val puzzle = outline("Puzzle", "M4 4H9A3 3 0 1 1 15 4H20V9A3 3 0 1 1 20 15V20H15A3 3 0 1 0 9 20H4V15A3 3 0 1 0 4 9Z")
    val more = outline("More", "M5 12H5.1M12 12H12.1M19 12H19.1", 2.8f)
    val allFolders = outline("AllFolders", "M7 17L17 7M7 7H17V17")
    val map = outline("Map", "M3 6L9 3L15 6L21 3V18L15 21L9 18L3 21Z M9 3V18 M15 6V21")
    val book = outline("Book", "M12 7V21 M3 18Q2 18 2 17V4Q2 3 3 3H8Q12 3 12 7Q12 3 16 3H21Q22 3 22 4V17Q22 18 21 18H15Q12 18 12 21Q12 18 9 18Z")
    val shapes = outline("Shapes", "M8 10L12 3L16 10Z M4 14H9Q10 14 10 15V20Q10 21 9 21H4Q3 21 3 20V15Q3 14 4 14Z M21 17.5A3.5 3.5 0 1 1 14 17.5A3.5 3.5 0 1 1 21 17.5")
    val coffee = outline("Coffee", "M6 2V4M10 2V4M14 2V4 M17 8V17Q17 21 13 21H7Q3 21 3 17V9Q3 8 4 8H18A4 4 0 1 1 18 16H17")
    val space = outline("Space", "M2 7L12 2L22 7L12 12Z M2 12L12 17L22 12 M2 17L12 22L22 17")
    val expand = outline("Expand", "M6 9L12 15L18 9")
    val search = outline("Search", "M17.5 10.3A7.2 7.2 0 1 1 3.1 10.3A7.2 7.2 0 1 1 17.5 10.3 M15.5 15.5L21 21")
    val scan = outline("Scan", "M3 7V5Q3 3 5 3H8 M16 3H19Q21 3 21 5V7 M3 17V19Q3 21 5 21H8 M16 21H19Q21 21 21 19V17 M3 12H21")
    val sort = outline("Sort", "M6 3V21M2 17L6 21L10 17 M14 10V6Q14 3 17 3Q20 3 20 6V10 M14 7H20 M14 14H20L14 21H20")
    val table = outline("Table", "M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3Z M3 9H21 M9 3V21")
    val note = outline("Note", "M6 2H14L20 8V20Q20 22 18 22H6Q4 22 4 20V4Q4 2 6 2Z M14 2V8H20 M8 12H16 M8 16H16 M8 8H10")
    val folder = outline("Folder", "M2 6Q2 4 4 4H9L12 7H20Q22 7 22 9V18Q22 20 20 20H4Q2 20 2 18Z")
    val image = outline("Image", "M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3Z M5 21L15 11Q16 10 17 11L21 15 M10 8A2 2 0 1 1 6 8A2 2 0 1 1 10 8")
    val sync = outline("Sync", "M3 11A9 9 0 0 1 18 5L21 8M21 3V8H16 M21 13A9 9 0 0 1 6 19L3 16 M3 21V16H8")
}
