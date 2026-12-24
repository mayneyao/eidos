package space.eidos.android

import android.content.Context
import android.content.res.Configuration
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

internal enum class AppAppearance(val label: String) {
    System("系统默认"), Light("浅色"), Dark("深色");

    fun resolve(systemNight: Boolean): Boolean = when (this) {
        System -> systemNight
        Light -> false
        Dark -> true
    }

    companion object {
        private const val KEY = "app-theme"
        var selected by mutableStateOf(System)
            private set

        fun load(context: Context) {
            val stored = context.getSharedPreferences("appearance", Context.MODE_PRIVATE).getString(KEY, null)
            selected = entries.firstOrNull { it.name == stored } ?: System
        }

        fun select(context: Context, value: AppAppearance) {
            context.getSharedPreferences("appearance", Context.MODE_PRIVATE).edit().putString(KEY, value.name).apply()
            selected = value
        }
    }
}

internal fun Configuration.applyAppearance(dark: Boolean) {
    val night = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
    uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
}

// Equal to the mobile WebView backdrop, including its alpha over the system insets.
@Composable
internal fun mobileSheetScrim() =
    if (isSystemInDarkTheme()) Color(0x7A000000) else Color(0x47122141)

@Composable
internal fun eidosColorScheme() =
    if (isSystemInDarkTheme())
        darkColorScheme(
            primary = Color(0xFF85AAFF),
            onPrimary = Color(0xFF172030),
            background = Color(0xFF172030),
            surface = Color(0xFF172030),
            surfaceContainer = Color(0xFF24334A),
            onBackground = Color(0xFFF8FAFF),
            onSurface = Color(0xFFF8FAFF),
            onSurfaceVariant = Color(0xFFA6B5CB),
            surfaceTint = Color.Transparent,
            surfaceContainerLow = Color(0xFF24334A),
            surfaceContainerHigh = Color(0xFF24334A),
            surfaceContainerHighest = Color(0xFF29354B),
            outline = Color(0xFF71717A),
            outlineVariant = Color(0xFF2D3C55),
            secondaryContainer = Color(0xFF23365F),
            onSecondaryContainer = Color(0xFFF8FAFF),
        )
    else
        lightColorScheme(
            primary = Color(0xFF3364ED),
            error = Color(0xFFD13F38),
            onPrimary = Color.White,
            background = Color(0xFFFFFFFF),
            surface = Color(0xFFFFFFFF),
            surfaceContainer = Color(0xFFF3F5FA),
            onBackground = Color(0xFF192237),
            onSurface = Color(0xFF192237),
            onSurfaceVariant = Color(0xFF64718A),
            surfaceTint = Color.Transparent,
            surfaceContainerLow = Color(0xFFF6F8FD),
            surfaceContainerHigh = Color(0xFFE8EFFF),
            surfaceContainerHighest = Color(0xFFEDF2FF),
            outline = Color(0xFF71717A),
            outlineVariant = Color(0xFFE8ECF4),
            secondaryContainer = Color(0xFFE8EFFF),
            onSecondaryContainer = Color(0xFF3364ED),
        )
