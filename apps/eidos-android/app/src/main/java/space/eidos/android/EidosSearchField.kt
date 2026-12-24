package space.eidos.android

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** Shared by Space search and the plugin catalog. The caller owns outer spacing. */
@Composable
internal fun EidosSearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
) {
    val keyboard = LocalSoftwareKeyboardController.current
    if (compact) {
        val colors = MaterialTheme.colorScheme
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            modifier = modifier.background(colors.surfaceContainer, RoundedCornerShape(14.dp)),
            singleLine = true,
            cursorBrush = SolidColor(colors.primary),
            textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.onSurface),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
            decorationBox = { input ->
                Row(Modifier.heightIn(min = 42.dp).padding(start = 13.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(LibraryIcons.search, null, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
                    Box(Modifier.weight(1f).padding(horizontal = 9.dp)) {
                        if (value.isEmpty()) Text(placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                        input()
                    }
                    if (value.isNotEmpty()) IconButton(onClick = { onValueChange("") }, modifier = Modifier.size(44.dp,42.dp)) {
                        Icon(Icons.Outlined.Close, tr("清空搜索"), Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                    }
                }
            },
        )
        return
    }
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier,
        placeholder = { Text(placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        textStyle = MaterialTheme.typography.bodyLarge,
        shape = MaterialTheme.shapes.small,
        leadingIcon = { Icon(Icons.Outlined.Search, null, Modifier.size(20.dp)) },
        trailingIcon = {
            if (value.isNotEmpty()) IconButton(onClick = { onValueChange("") }) {
                Icon(Icons.Outlined.Close, tr("清空搜索"), Modifier.size(20.dp))
            }
        },
        colors = OutlinedTextFieldDefaults.colors(
            unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant,
            focusedBorderColor = MaterialTheme.colorScheme.primary,
        ),
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
    )
}
