package space.eidos.android

import android.content.Context
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import org.json.JSONObject
import java.util.Locale

/** App-wide preference; system is deliberately stored separately from its resolved locale. */
internal object AppLanguage {
    private const val KEY = "app-language"
    private var preference by mutableStateOf("system")
    private var systemLanguage by mutableStateOf(Locale.getDefault().toLanguageTag())
    private val languageNames = linkedMapOf(
        "zh" to "中文",
        "en" to "English",
        "pt-BR" to "Português (Brasil)",
        "ja" to "日本語",
        "ko" to "한국어",
    )
    @Volatile private var catalogs: Map<String, Map<String, String>> = emptyMap()
    val choices = listOf("system") + languageNames.keys

    fun initialize(context: Context) {
        systemLanguage = context.resources.configuration.locales[0].toLanguageTag()
        preference = context.getSharedPreferences("appearance", Context.MODE_PRIVATE)
            .getString(KEY, "system").takeIf { it in choices } ?: "system"
        catalogs = languageNames.keys.filterNot { it == "zh" }
            .associateWith { readCatalog(context, it) }
    }

    private fun readCatalog(context: Context, language: String): Map<String, String> {
        val catalog = JSONObject(context.assets.open("$language.json").bufferedReader().use { it.readText() })
        return catalog.keys().asSequence().associateWith { catalog.getString(it) }
    }

    fun selected() = preference
    fun resolve(preference: String, languages: List<String>): String = when (preference) {
        in languageNames -> preference
        else -> when (languages.firstOrNull()?.substringBefore('-')?.substringBefore('_')?.lowercase(Locale.ROOT)) {
            "zh" -> "zh"
            "pt" -> "pt-BR"
            "ja" -> "ja"
            "ko" -> "ko"
            else -> "en"
        }
    }
    fun locale(): String = resolve(preference, listOf(systemLanguage))
    fun localeTag(language: String = locale()): String = when (language) {
        "zh" -> "zh-CN"
        "ja" -> "ja-JP"
        "ko" -> "ko-KR"
        else -> language
    }
    fun label(choice: String): String = languageNames[choice] ?: tr("跟随系统")
    fun updateSystem(language: String) { systemLanguage = language }
    fun set(context: Context, value: String) {
        require(value in choices)
        context.getSharedPreferences("appearance", Context.MODE_PRIVATE).edit().putString(KEY, value).apply()
        preference = value
    }
    fun text(source: String): String {
        val language = locale()
        if (language == "zh") return source
        val currentCatalogs = catalogs
        return currentCatalogs[language]?.get(source) ?: currentCatalogs["en"]?.get(source) ?: source
    }
}

internal fun tr(source: String, vararg arguments: Any?): String =
    Regex("\\{(\\d+)\\}").replace(AppLanguage.text(source)) { match ->
        arguments.getOrNull(match.groupValues[1].toInt())?.toString() ?: match.value
    }

@Composable
internal fun LanguageSheet(selected: String, select: (String) -> Unit, close: () -> Unit) {
    LibrarySheet(tr("语言"), close) {
        Column(Modifier.selectableGroup()) {
            AppLanguage.choices.forEach { choice ->
                SettingsChoice(AppLanguage.label(choice), selected == choice) { select(choice) }
            }
        }
    }
}
