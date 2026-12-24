package space.eidos.android

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private enum class CustomConnectMode { Connect, Download }

@Composable
internal fun CustomSyncScreen(state: AppState, model: EidosModel) {
    val context = androidx.compose.ui.platform.LocalContext.current.applicationContext
    val saved = remember { runCatching { CustomSyncClient.saved(context) }.getOrNull() }
    var origin by rememberSaveable { mutableStateOf(saved?.url.orEmpty()) }
    var token by remember { mutableStateOf(saved?.token.orEmpty()) }
    var password by remember(state.customSpaces) { mutableStateOf("") }
    var showToken by rememberSaveable { mutableStateOf(false) }
    var showPassword by remember(state.customSpaces) { mutableStateOf(false) }
    var direct by rememberSaveable { mutableStateOf(false) }
    var downloading by rememberSaveable { mutableStateOf(false) }
    var disconnecting by remember { mutableStateOf(false) }
    var advancedOpen by rememberSaveable { mutableStateOf(false) }
    var selectedSpaceUrl by rememberSaveable { mutableStateOf<String?>(null) }
    var mode by rememberSaveable { mutableStateOf(CustomConnectMode.Connect) }
    val ready = !state.busy && !state.syncing && !state.peerBusy
    val remote = state.graft?.remoteUrl
    DisposableEffect(model) { onDispose { model.cancelCustomSync() } }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding().padding(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (state.customSpaces != null) {
            CustomServerBrowseResults(
                state = state,
                model = model,
                origin = origin,
                token = token,
                password = password,
                onPassword = { password = it },
                showPassword = showPassword,
                onTogglePassword = { showPassword = !showPassword },
                ready = ready,
                remote = remote,
                selectedSpaceUrl = selectedSpaceUrl,
                onSelectSpace = { selectedSpaceUrl = it },
                mode = mode,
                onMode = { mode = it },
            )
            DownloadProgressView(state.downloadProgress)
        } else if (remote != null) {
            CustomServerConnected(
                state = state,
                model = model,
                ready = ready,
                onDisconnect = { disconnecting = true },
                edit = {
                    Box(Modifier.padding(top = 4.dp)) {
                        CustomServerFields(
                            state = state,
                            model = model,
                            origin = origin,
                            onOrigin = { origin = it; token = ""; model.clearCustomSpaces() },
                            token = token,
                            onToken = { token = it; model.clearCustomSpaces() },
                            showToken = showToken,
                            onToggleToken = { showToken = !showToken },
                            ready = ready,
                            browseLabel = tr("浏览服务器 Space"),
                            onBrowse = { model.loadCustomSpaces(origin, token) },
                        )
                    }
                },
            )
            state.syncMessage?.let {
                Text(it, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall)
            }
            TextButton(
                onClick = { model.syncRemote(publish = true) },
                enabled = ready,
                modifier = Modifier.padding(top = 2.dp),
            ) { Text(tr("首次发布到空仓库")) }
            Text(
                tr("仅在远程仓库为空时首次发布。已有远程版本请使用立即同步。"),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            DownloadProgressView(state.downloadProgress)
            CustomAdvancedSection(
                open = advancedOpen,
                onToggle = { advancedOpen = !advancedOpen },
                ready = ready,
                onDirect = { direct = true },
                onDownload = { downloading = true },
            )
        } else {
            Text(
                tr("填写与桌面端相同的服务器地址和访问密钥，无需 Eidos 账号。"),
                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 20.sp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(bottom = 6.dp),
            )
            if (!ready) TextButton(onClick = model::cancelCustomSync) { Text(tr("停止同步")) }
            Box(
                Modifier.fillMaxWidth().padding(bottom = 12.dp)
                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(12.dp))
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp))
                    .padding(horizontal = 4.dp),
            ) {
                SyncSpaceRow(state, model)
            }
            CustomServerFields(
                state = state,
                model = model,
                origin = origin,
                onOrigin = { origin = it; token = ""; model.clearCustomSpaces() },
                token = token,
                onToken = { token = it; model.clearCustomSpaces() },
                showToken = showToken,
                onToggleToken = { showToken = !showToken },
                ready = ready,
                browseLabel = tr("浏览服务器 Space"),
                onBrowse = { model.loadCustomSpaces(origin, token) },
            )
            DownloadProgressView(state.downloadProgress)
            CustomAdvancedSection(
                open = advancedOpen,
                onToggle = { advancedOpen = !advancedOpen },
                ready = ready,
                onDirect = { direct = true },
                onDownload = { downloading = true },
            )
        }
    }
    if (direct) SyncConnectionSheet(remote, !ready, { direct = false }) { url, key -> model.connectRemote(url, key) { direct = false } }
    if (downloading) CloneSpaceSheet(!ready, state.downloadProgress, { downloading = false }) { name, url, key -> model.cloneCustomSpace(name, url, key) { downloading = false } }
    if (disconnecting) AlertDialog(
        onDismissRequest = { disconnecting = false },
        title = { Text(tr("断开此 Space 的服务器连接？")) },
        text = { Text(tr("只清除此手机上的连接和凭证，文件、版本历史和服务器副本会保留。")) },
        confirmButton = {
            TextButton(onClick = { disconnecting = false; model.disconnectRemote() }, enabled = ready) {
                Text(tr("断开连接"))
            }
        },
        dismissButton = { TextButton(onClick = { disconnecting = false }) { Text(tr("取消")) } },
    )
}

@Composable
private fun CustomServerFields(
    state: AppState,
    model: EidosModel,
    origin: String,
    onOrigin: (String) -> Unit,
    token: String,
    onToken: (String) -> Unit,
    showToken: Boolean,
    onToggleToken: () -> Unit,
    ready: Boolean,
    browseLabel: String,
    onBrowse: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        CustomFieldLabel(tr("服务器地址"))
        OutlinedTextField(
            origin,
            onOrigin,
            Modifier.fillMaxWidth(),
            enabled = ready,
            placeholder = { Text("https://sync.example.com") },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        )
        CustomFieldLabel(tr("服务器访问密钥"), Modifier.padding(top = 8.dp))
        OutlinedTextField(
            token,
            onToken,
            Modifier.fillMaxWidth(),
            enabled = ready,
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant),
            visualTransformation = if (showToken) VisualTransformation.None else PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            trailingIcon = {
                IconButton(onClick = onToggleToken, enabled = ready) {
                    Icon(
                        if (showToken) Icons.Outlined.Visibility else Icons.Outlined.VisibilityOff,
                        if (showToken) tr("隐藏访问密钥") else tr("显示访问密钥"),
                        Modifier.size(19.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            },
        )
        Text(
            tr("访问密钥和同步密码会加密保存在此设备上。"),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (origin.trim().startsWith("http://")) {
            Text(
                tr("加密同步需要 HTTPS；HTTP 仅支持本机回环地址。请为自建服务器配置 HTTPS。"),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }
        Spacer(Modifier.height(6.dp))
        SheetButton(browseLabel, ready && origin.isNotBlank() && token.isNotBlank(), onClick = onBrowse)
    }
}

@Composable
private fun CustomFieldLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier.padding(start = 2.dp),
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun CustomServerBrowseResults(
    state: AppState,
    model: EidosModel,
    origin: String,
    token: String,
    password: String,
    onPassword: (String) -> Unit,
    showPassword: Boolean,
    onTogglePassword: () -> Unit,
    ready: Boolean,
    remote: String?,
    selectedSpaceUrl: String?,
    onSelectSpace: (String?) -> Unit,
    mode: CustomConnectMode,
    onMode: (CustomConnectMode) -> Unit,
) {
    val spaces = state.customSpaces ?: return
    val colors = MaterialTheme.colorScheme
    val selected = spaces.firstOrNull { it.url == selectedSpaceUrl && it.uuid != null }
        ?: spaces.firstOrNull { it.url == state.graft?.remoteUrl && it.uuid != null }
        ?: spaces.firstOrNull { it.uuid != null }
    LaunchedEffect(spaces) {
        if (selectedSpaceUrl != selected?.url) {
            onSelectSpace(selected?.url)
        }
    }
    Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            originHost(origin),
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(
            tr("在服务器上找到 {0} 个空间，选一个连接。", spaces.size),
            style = MaterialTheme.typography.bodySmall,
            color = colors.onSurfaceVariant,
        )
        if (spaces.isEmpty()) {
            Text(tr("此服务器尚无 Space"), style = MaterialTheme.typography.bodyMedium)
        }
        spaces.forEach { space ->
            val isSelected = selected?.url == space.url
            Surface(
                Modifier.fillMaxWidth()
                    .then(
                        if (space.uuid != null) Modifier.selectable(
                            selected = isSelected,
                            enabled = ready,
                            role = Role.RadioButton,
                        ) { onSelectSpace(space.url) } else Modifier,
                    ),
                shape = RoundedCornerShape(13.dp),
                color = if (isSelected) colors.secondaryContainer else colors.surface,
                border = BorderStroke(
                    1.dp,
                    if (isSelected) colors.primary else colors.outlineVariant,
                ),
            ) {
                Row(
                    Modifier.padding(horizontal = 13.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(11.dp),
                ) {
                    Box(
                        Modifier.size(22.dp).border(
                            2.dp,
                            if (isSelected) colors.primary else colors.outline,
                            CircleShape,
                        ).background(if (isSelected) colors.primary else Color.Transparent, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (isSelected) Icon(Icons.Outlined.Check, null, Modifier.size(13.dp), tint = colors.onPrimary)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                space.displayName,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            if (space.displayName == state.spaceName) {
                                Surface(shape = RoundedCornerShape(999.dp), color = colors.surfaceContainerHigh) {
                                    Text(
                                        tr("同名"),
                                        Modifier.padding(horizontal = 8.dp, vertical = 1.dp),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = colors.primary,
                                    )
                                }
                            }
                        }
                        if (space.uuid == null) {
                            Text(
                                tr("此仓库未加密，请使用高级连接"),
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.error,
                            )
                        } else {
                            Text(
                                space.name,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
        CustomFieldLabel(tr("同步密码"), Modifier.padding(top = 8.dp))
        OutlinedTextField(
            password,
            onPassword,
            Modifier.fillMaxWidth(),
            enabled = ready,
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant),
            visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            trailingIcon = {
                IconButton(onClick = onTogglePassword, enabled = ready) {
                    Icon(
                        if (showPassword) Icons.Outlined.Visibility else Icons.Outlined.VisibilityOff,
                        if (showPassword) tr("隐藏同步密码") else tr("显示同步密码"),
                        Modifier.size(19.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            },
        )
        Text(
            tr("输入在桌面端为此空间设置的同步密码。"),
            style = MaterialTheme.typography.bodySmall,
            color = colors.onSurfaceVariant,
        )
        CustomFieldLabel(tr("如何连接"), Modifier.padding(top = 8.dp))
        CustomModeChoice(
            selected = mode == CustomConnectMode.Connect,
            enabled = ready && (remote == null || selected?.url == remote),
            title = tr("连接当前空间"),
            detail = tr("把当前本地空间与服务器空间关联"),
        ) { onMode(CustomConnectMode.Connect) }
        CustomModeChoice(
            selected = mode == CustomConnectMode.Download,
            enabled = ready,
            title = tr("下载到本机"),
            detail = tr("把服务器空间下载为新的本地副本"),
        ) { onMode(CustomConnectMode.Download) }
        val canConnect = selected != null && selected.uuid != null &&
            (remote == null || selected.url == remote)
        val canDownload = selected != null && selected.uuid != null
        val connectNow: () -> Unit = {
            if (mode == CustomConnectMode.Download && canDownload) {
                model.downloadCustomSpace(origin, token, password, selected!!)
            } else if (canConnect) {
                model.connectCustomSpace(origin, token, password, selected)
            }
        }
        val primaryEnabled = ready && password.isNotBlank() &&
            ((mode == CustomConnectMode.Connect && canConnect) || (mode == CustomConnectMode.Download && canDownload))
        Spacer(Modifier.height(4.dp))
        if (remote == null) {
            if (mode == CustomConnectMode.Connect) {
                TextButton(
                    onClick = { model.connectCustomSpace(origin, token, password) },
                    enabled = ready && password.isNotBlank(),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(tr("为当前 Space 开启同步")) }
            }
        }
        SheetButton(
            if (mode == CustomConnectMode.Download) tr("下载到本机") else if (remote != null) tr("更新连接凭据") else tr("连接此空间"),
            primaryEnabled,
            onClick = connectNow,
        )
    }
}

@Composable
private fun CustomModeChoice(
    selected: Boolean,
    enabled: Boolean,
    title: String,
    detail: String,
    onSelect: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onSelect),
        shape = RoundedCornerShape(13.dp),
        color = if (selected) colors.secondaryContainer else colors.surface,
        border = BorderStroke(1.dp, if (selected) colors.primary else colors.outlineVariant),
    ) {
        Row(
            Modifier.padding(horizontal = 13.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Box(
                Modifier.size(22.dp).border(2.dp, if (selected) colors.primary else colors.outline, CircleShape)
                    .background(if (selected) colors.primary else Color.Transparent, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                if (selected) Icon(Icons.Outlined.Check, null, Modifier.size(13.dp), tint = colors.onPrimary)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                    color = if (enabled) colors.onSurface else colors.onSurfaceVariant)
                Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun CustomAdvancedSection(
    open: Boolean,
    onToggle: () -> Unit,
    ready: Boolean,
    onDirect: () -> Unit,
    onDownload: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().padding(top = 14.dp),
        shape = RoundedCornerShape(13.dp),
        color = if (isSystemInDarkTheme()) colors.surfaceContainer else Color(0xFFF7F9FD),
        border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column {
            Row(
                Modifier.fillMaxWidth().clickable(enabled = ready, onClick = onToggle)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(11.dp),
            ) {
                Icon(Icons.Outlined.Lock, null, Modifier.size(19.dp), tint = colors.primary)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(tr("高级连接"), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    Text(
                        tr("连接未加密的 Graft 仓库"),
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant,
                    )
                }
                Icon(
                    if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                    null,
                    Modifier.size(18.dp),
                    tint = colors.onSurfaceVariant,
                )
            }
            if (open) {
                Column(Modifier.padding(start = 14.dp, end = 14.dp, bottom = 10.dp)) {
                    Text(
                        tr("高级：未加密 Graft 仓库"),
                        style = MaterialTheme.typography.titleSmall,
                    )
                    Text(
                        tr("用于直接提供 Graft 协议的服务器。需要完整仓库地址；此入口不能打开桌面加密 Space。"),
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 6.dp),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = onDirect, enabled = ready) { Text(tr("直接连接仓库")) }
                        TextButton(onClick = onDownload, enabled = ready) { Text(tr("下载远程 Space")) }
                    }
                }
            }
        }
    }
}

@Composable
private fun CustomServerConnected(
    state: AppState,
    model: EidosModel,
    ready: Boolean,
    onDisconnect: () -> Unit,
    edit: @Composable () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val graft = state.graft
    val remote = graft?.remoteUrl ?: return
    var editing by rememberSaveable { mutableStateOf(false) }

    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Surface(
            Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(14.dp),
            color = colors.surface,
            border = BorderStroke(1.dp, colors.outlineVariant),
        ) {
            Column(Modifier.padding(horizontal = 14.dp)) {
                CustomInfoRow(
                    icon = Icons.Outlined.Dns,
                    title = tr("服务器地址"),
                    subtitle = originHost(remote),
                    value = null,
                )
                HorizontalDivider(Modifier.padding(start = 32.dp), color = colors.outlineVariant)
                CustomInfoRow(
                    icon = LibraryIcons.space,
                    title = tr("当前空间"),
                    subtitle = tr("连接当前空间"),
                    value = state.spaceName,
                )
                HorizontalDivider(Modifier.padding(start = 32.dp), color = colors.outlineVariant)
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = ready) { model.setAutomaticSync(!state.automaticSync.enabled) }
                        .heightIn(min = 52.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(11.dp),
                ) {
                    Icon(LibraryIcons.sync, null, Modifier.size(19.dp), tint = colors.primary)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(tr("自动同步"), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            state.automaticSync.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant,
                        )
                    }
                    Switch(checked = state.automaticSync.enabled, onCheckedChange = null, enabled = ready)
                }
                HorizontalDivider(Modifier.padding(start = 32.dp), color = colors.outlineVariant)
                CustomInfoRow(
                    icon = Icons.Outlined.Schedule,
                    title = tr("上次同步"),
                    subtitle = syncOverviewTitle(state),
                    value = null,
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        SheetButton(
            if (graft.syncStatus == "needs_merge") tr("检查并合并") else tr("立即同步"),
            ready,
        ) {
            if (graft.syncStatus == "needs_merge") model.beginMerge() else model.syncRemote()
        }
        Surface(
            Modifier.fillMaxWidth().padding(top = 12.dp),
            shape = RoundedCornerShape(14.dp),
            color = colors.surface,
            border = BorderStroke(1.dp, colors.outlineVariant),
        ) {
            Column(Modifier.padding(horizontal = 14.dp)) {
                CustomNavRow(
                    icon = Icons.Outlined.MoreHoriz,
                    title = tr("修改服务器设置"),
                    enabled = ready,
                ) { editing = !editing }
                HorizontalDivider(Modifier.padding(start = 32.dp), color = colors.outlineVariant)
                CustomNavRow(
                    icon = Icons.Outlined.Lock,
                    title = tr("断开连接"),
                    subtitle = tr("断开后本机文件仍可继续使用"),
                    enabled = ready,
                    destructive = true,
                    onClick = onDisconnect,
                )
            }
        }
        if (editing) edit()
    }
}

@Composable
private fun CustomInfoRow(icon: ImageVector, title: String, subtitle: String, value: String?) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Icon(icon, null, Modifier.size(19.dp), tint = colors.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (value != null) {
            Text(value, fontSize = 13.sp, color = colors.onSurfaceVariant, maxLines = 1,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 120.dp))
        }
    }
}

@Composable
private fun CustomNavRow(
    icon: ImageVector,
    title: String,
    subtitle: String? = null,
    enabled: Boolean,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Icon(icon, null, Modifier.size(19.dp), tint = if (destructive) colors.error else colors.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                color = if (destructive) colors.error else colors.onSurface)
            if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
        }
        Icon(LibraryIcons.next, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
    }
}

internal fun originHost(origin: String): String {
    val trimmed = origin.trim()
    val host = runCatching { java.net.URI(trimmed).host }.getOrNull()
    return host?.takeIf { it.isNotBlank() } ?: trimmed.removePrefix("https://").removePrefix("http://").substringBefore('/')
}

internal fun customSyncTimeLabel(timestampMs: Long): String {
    val locale = java.util.Locale.forLanguageTag(AppLanguage.localeTag())
    val formatter = java.text.DateFormat.getDateTimeInstance(
        java.text.DateFormat.SHORT,
        java.text.DateFormat.SHORT,
        locale,
    )
    return formatter.format(java.util.Date(timestampMs))
}
