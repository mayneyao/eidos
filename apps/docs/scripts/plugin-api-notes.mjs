// Human-written behavior, shared by the English and Chinese reference renderer.
export const notes = {
  "ViewCapabilities.askAgent": [
    "Standalone Eidos file views can propose a declared skill and up to 12,000 characters of context for review. The user decides whether to add the draft to side chat and send it.",
    "独立 Eidos 文件视图可提议使用本插件声明的 Skill，并附带最多 12,000 字符的上下文。用户预览后自行决定是否添加到侧边对话、是否发送。",
  ],
  "PluginManifest.ai": [
    "Declare only the operations you use, up to four unique entries. API 3.22 supports `classify` and `generateImage`. API 3.23 adds `transcribe` for local speech recognition. API 3.25 adds `translate` for local on-device translation; it also grants `translationStatus`, which cannot be listed in `ai`. Approval covers the current Space and package revision. Provider calls may incur charges. Sending reference images requires confirmation each time. Local translation never downloads models or sends text off device.",
    "只声明需要的操作，最多四项且不重复。API 3.22 支持 `classify` 和 `generateImage`，API 3.23 新增本地语音转写 `transcribe`，API 3.25 新增本机翻译 `translate`；声明 `translate` 会同时授予 `translationStatus`，但不能在 `ai` 中列出它。授权限于当前 Space 和插件包版本。调用模型服务商可能产生费用，发送参考图仍需逐次确认。本地翻译不会下载模型或把文本发送到设备外。",
  ],
  "PluginManifest.browser": [
    "Lite API 3.24. Set `microphone: true` to let a standalone page request audio capture. Recording requires separate user consent. See [Record and transcribe audio](/plugins/audio/).",
    "Lite API 3.24 支持设置 `microphone: true`，让独立页面申请录音。录音需要用户单独授权。参见[录音与本地转写](/zh-cn/plugins/audio/)。",
  ],
  "PluginAI.transcribe": [
    "Lite API 3.23. Declare `transcribe` in `ai`. Pass a complete `fs.getFile()` handle for large files. In-memory audio is limited to 16 MiB. See [audio formats, models and examples](/plugins/audio/).",
    "Lite API 3.23。在 `ai` 中声明 `transcribe`。大文件请传入 `fs.getFile()` 返回的完整句柄。内存音频上限为 16 MiB。参见[音频格式、模型和示例](/zh-cn/plugins/audio/)。",
  ],
  "PluginAI.translate": [
    "Lite API 3.25. Declare `translate` in `ai`; it also grants `translationStatus`. Pass distinct supported lowercase language codes and 1–50,000 UTF-16 code units of text. Runs only on this device with cached, verified language packs; never downloads, uses the network or falls back. `signal` is client-side only and is never sent to the host. Rejects with `INVALID_REQUEST`, `DEPENDENCY_MISSING`, `BUSY`, `CANCELLED` or `IO_ERROR`. See [local translation](/plugins/translation/).",
    "Lite API 3.25。在 `ai` 中声明 `translate`，同时授予 `translationStatus`。传入不同且受支持的小写语言代码，以及 1–50,000 个 UTF-16 代码单元的文本。仅在本机使用已缓存并通过校验的语言包运行，不会下载、访问网络或回退。`signal` 仅在客户端使用，绝不发送到宿主。失败以 `INVALID_REQUEST`、`DEPENDENCY_MISSING`、`BUSY`、`CANCELLED` 或 `IO_ERROR` 拒绝。参见[本地翻译](/zh-cn/plugins/translation/)。",
  ],
  "PluginAI.translationStatus": [
    "Lite API 3.25. Granted by declaring `translate`; do not list `translationStatus` in the manifest. Accepts distinct supported lowercase language codes. Returns `ready`, `disabled` or `download-required` without starting inference or downloading models. See [local translation](/plugins/translation/).",
    "Lite API 3.25。声明 `translate` 后自动授予，不能在清单中列出 `translationStatus`。传入不同且受支持的小写语言代码。返回 `ready`、`disabled` 或 `download-required`，不会启动推理或下载模型。参见[本地翻译](/zh-cn/plugins/translation/)。",
  ],
  "PluginFileSystem.getFile": [
    "Lite API 3.23. The handle reads lazily. Use `slice()` for a byte range or `stream()` for incremental reads. See [streaming files](/plugins/files/).",
    "Lite API 3.23。返回的句柄按需读取数据。用 `slice()` 选取字节范围，或用 `stream()` 分块读取。参见[流式读写](/zh-cn/plugins/files/)。",
  ],
  "PluginFileSystem.createWritable": [
    "Lite API 3.23. Requires write access. Call `close()` to commit or `abort()` to discard pending changes. See [streaming files](/plugins/files/).",
    "Lite API 3.23。需要写权限。调用 `close()` 提交，或调用 `abort()` 放弃尚未提交的更改。参见[流式读写](/zh-cn/plugins/files/)。",
  ],
  "PluginAI.classify": [
    "Pass JSON state and 1–128 named questions within 1 MiB. Answers use the same keys. Configure a default classification model first.",
    "传入 JSON 状态和 1–128 个带名称的问题，总计不超过 1 MiB。回答沿用相同的键。需先配置默认分类模型。",
  ],
  "PluginAI.generateImage": [
    "Pass a nonempty text prompt up to 16,000 UTF-16 code units and an optional references array of 1–4 PNG, JPEG, WebP or GIF images as `{mimeType, data}` base64 pairs, 16 MiB total. References require a reference-capable default model and separate confirmation on every call. Returns images with MIME types and base64 data. It does not write files or create a chat.",
    "传入非空文本提示（最多 16,000 个 UTF-16 码元）和可选的 references 数组，包含 1–4 张 PNG、JPEG、WebP 或 GIF 图片，格式为 `{mimeType, data}` Base64 对，合计最多 16 MiB。参考图要求默认模型支持图片输入，且每次调用都需单独确认。返回图片的 MIME 类型与 Base64 数据，不写文件或创建会话。",
  ],
  "PluginManifest.eidosFiles": [
    "API 3.22. Request only the needed read, write and attachments flags. write and attachments require read. Approval covers existing `.eidos` files and linked File-field attachments in the Space for the current package hash. It does not grant ordinary Space files, raw SQLite or private `.eidos`/`.graft` directories.",
    "API 3.22。只申请需要的 read、write、attachments 标志，write 和 attachments 需要 read。授权按插件包哈希覆盖当前 Space 中已有的 `.eidos` 文件及关联 File 字段附件，不授予普通 Space 文件、原始 SQLite 或私有 `.eidos`/`.graft` 目录访问。",
  ],
  "ViewCapabilities.eidosFiles": [
    "Available to approved standalone Page and File Views. Opening a View again does not prompt for this already approved scope. Embedded Views, result-only pages, extensions, actions and backgrounds do not receive it.",
    "提供给已获授权的独立 Page 和 File View。再次打开 View 不会为已批准的这项范围弹窗。嵌入 View、仅结果页面、extension、action 和 background 不提供该能力。",
  ],
  "EidosFiles.open": [
    "Reads an existing Space-relative `.eidos` file and returns its file ID, revision, tables and field schemas. Paths must be local and contain no symbolic links.",
    "读取 Space 中已有的相对路径 `.eidos` 文件，返回文件 ID、修订版本、表与字段结构。路径必须为本地路径且不含符号链接。",
  ],
  "EidosFiles.read": [
    "Reads up to 100 rows from one table. Select 1–48 unique fields explicitly when the table has more than 48 fields. File values contain metadata only. A concurrent file change fails with STALE_REVISION.",
    "从一张表读取最多 100 行。表超过 48 个字段时必须显式选择 1–48 个不重复字段。File 值只包含元数据。并发文件变化会以 STALE_REVISION 失败。",
  ],
  "EidosFiles.createTable": [
    "Requires write. Accepts 1–16 simple writable fields and requires the latest fileId and revision. Formula, lookup and destructive schema operations are unavailable.",
    "需要 write。接受 1–16 个可写简单字段，并要求最新的 fileId 与 revision。不提供 Formula、Lookup 和破坏性结构操作。",
  ],
  "EidosFiles.addField": [
    "Requires write and the latest fileId and revision. Adds one simple writable field. Relation properties must reference a table discovered from the current schema.",
    "需要 write 及最新的 fileId、revision。添加一个可写简单字段。Relation 属性必须引用当前结构中发现的表。",
  ],
  "EidosFiles.insert": [
    "Requires write and the latest fileId and revision. File inputs use up to eight `{name, data}` base64 entries, 16 MiB total per row, and require attachments. Revision check, attachment import and row commit share one mutation gate and failed writes remove newly imported files.",
    "需要 write 及最新的 fileId、revision。File 输入使用最多 8 个 `{name, data}` Base64 项，每行合计最多 16 MiB，并且需要 attachments。修订检查、附件导入和行提交共用同一修改闸门，写入失败会移除新导入的文件。",
  ],
  "EidosFiles.update": [
    "Requires write and the latest fileId and revision. Updates the named row with the same typed values and attachment handling as insert.",
    "需要 write 及最新的 fileId、revision。按与 insert 相同的类型值和附件规则更新指定行。",
  ],
  "EidosFiles.delete": [
    "Requires write and the latest fileId and revision. Deletes 1–100 distinct row IDs and returns the deleted count and resulting revision.",
    "需要 write 及最新的 fileId、revision。删除 1–100 个不重复行 ID，返回删除数量和新的修订版本。",
  ],
  "EidosFiles.readAttachment": [
    "Requires read and attachments. Reads one attachment from a File field by index (default 0, first eight entries). `original` returns verified bytes up to 16 MiB for a local managed attachment or bytes of a canonical inline image (at most 1 MiB). Remote `https:` links are not fetched and fail with `UNSUPPORTED_API`. `thumbnail` returns a host-generated raster preview up to 128 KiB for local or inline images, or fails when unavailable.",
    "需要 read 和 attachments。按索引从 File 字段读取一个附件（默认 0，最多前 8 个条目）。`original` 对本地受管附件返回最多 16 MiB 的已校验字节，或返回规范内联图片的字节（按文件格式最多 1 MiB）。不会抓取远程 `https:` 链接，请求以 `UNSUPPORTED_API` 失败。`thumbnail` 返回宿主为本地或内联图片生成的栅格预览，最多 128 KiB，不可用时调用失败。",
  ],
  "PluginManifest.agent": [
    "Eidos Lite requires approval for the Space and package hash. Tools and skills require API 3.14, observation 3.15, metrics and summary cards 3.16, result pages 3.17, draft proposals 3.18, database access 3.20 and session titles 3.21. Titles may contain user text.",
    "Eidos Lite 按 Space 和插件包哈希授权。工具与技能要求 API 3.14，活动观察要求 3.15，指标与摘要卡片要求 3.16，结果页面要求 3.17，草稿建议要求 3.18，数据库访问要求 3.20，会话标题要求 3.21。标题可能包含用户原文。",
  ],
  "ViewCapabilities.agent": [
    "Each callback replaces the snapshot. Standalone pages see open sessions in this window and Space. Result pages are limited to their originating session. Register the returned disposable with ctx.subscriptions.",
    "每次回调替换完整快照。独立页面可查看当前窗口和 Space 中打开的会话，结果页只可查看来源会话。将返回的订阅对象注册到 ctx.subscriptions。",
  ],
  "AgentViewResult.proposeDraft": [
    "Requires ui.draft and ui.view. Pass plain text up to 8192 UTF-16 code units. Leading slash commands are rejected. Resolution acknowledges a preview request only. The user controls insertion and sending.",
    "需声明 ui.draft 和 ui.view。传入不超过 8192 个 UTF-16 码元的纯文本，不接受以斜杠命令开头的内容。调用成功只表示已请求预览，由用户决定是否插入和发送。",
  ],
  "PluginManifest.sidecar": [
    "Requires Lite API 3.8 for fixed launches or 3.9 for configurable. Default command is an executable basename; args contains at most 64 strings. configurable: true allows `start({ command, args })` with a reviewed executable basename or absolute path. The Space cannot supply executables. No shell, installation, environment or cwd override is granted.",
    "固定启动要求 Lite API 3.8，configurable 要求 3.9。默认 command 为可执行文件名，args 最多 64 个字符串。configurable: true 允许 `start({ command, args })` 使用经审阅的文件名或绝对路径。Space 内不能提供程序；不授予 shell、安装、环境变量或工作目录覆盖能力。",
  ],
  "CommonCapabilities.sidecar": [
    "Available only to standalone page and file Views declaring manifest.sidecar. Not provided to extensions, actions, embedded resources, JavaScript backgrounds, CLI Serve or mobile.",
    "仅提供给声明 manifest.sidecar 的独立页面和文件 View；extension、命令、嵌入资源、JavaScript 后台、CLI Serve 和移动端均不提供。",
  ],
  "PluginSidecar.status": [
    "Discovery only: available means an executable was found; running means an owned native process exists. Neither implies protocol readiness or a compatible program version. Does not execute, install or prompt.",
    "仅查询：available 表示找到了程序，running 表示存在所属原生进程；均不保证协议就绪或程序版本兼容。不会执行、安装或弹出授权。",
  ],
  "PluginSidecar.start": [
    "Checks persisted approval per Space, package revision and exact program identity including argv; requests review when missing or changed. Installation/enablement may include the concrete default launch. Overrides require configurable: true. An existing different launch must be stopped first. Pending startup expires after five minutes and is cancelled with its initiating View. Closing a started View only detaches it. Success means OS spawn, not protocol readiness.",
    "核对按 Space、包修订及含参数的精确程序身份保存的授权，缺失或变化时请求审阅。安装或启用可审阅具体默认启动；覆盖须声明 configurable: true。不同的已有进程须先停止。待启动确认最多五分钟，随发起 View 取消；已启动后关闭 View 仅断开连接。成功仅表示系统启动程序，不代表协议就绪。",
  ],
  "PluginSidecar.stop": [
    "Stops the shared owned process tree and awaits exit, affecting every attached View. Stop retains consent; disabling or uninstalling revokes it. Updating the plugin, leaving the Space, closing its owner window or quitting Lite also stops it. Native side effects are not undone.",
    "停止共享的所属进程树并等待退出，影响所有已连接 View。Stop 保留授权，禁用或卸载撤销授权。更新插件、离开 Space、关闭所属窗口或退出 Lite 也会停止进程；不会撤销已产生的原生修改。",
  ],
  "PluginSidecar.send": [
    "Writes one JSON value followed by LF. Each frame including LF is limited to 1 MiB; queued stdin including the incoming frame is limited to 4 MiB. Completion means stream write completion, not a native protocol response.",
    "写入一个 JSON 值并追加 LF。包含 LF 的单帧最多 1 MiB；含本次新帧的待写 stdin 最多 4 MiB。完成表示流写入完成，不表示收到原生协议回复。",
  ],
  "PluginSidecar.onEvent": [
    "Subscribes without starting a process. Returns a disposable observer; closing the View unsubscribes. stdout is LF-delimited JSON (CRLF accepted). Records default to 1 MiB excluding CRLF; API 3.12 permits manifest.sidecar.maxOutputFrameBytes, an integer from 1 to 16777216. The per-second stdout byte limit is max(16 MiB, twice the record limit); stderr over 1 MiB/s is dropped. Malformed or oversized output emits an error and stops the process; preserve that error when exit follows. Unicode line separators are ordinary string content. Reconcile native state after reattaching because events are not replayed.",
    "订阅不会启动进程，返回可释放监听器，关闭 View 时取消订阅。stdout 以 LF 分隔 JSON（接受 CRLF），单条记录默认最多 1 MiB，不含 CRLF；API 3.12 可声明 manifest.sidecar.maxOutputFrameBytes，整数范围 1 至 16777216。stdout 每秒字节上限为 max(16 MiB, 单条记录上限的两倍)；stderr 每秒超出 1 MiB 的部分丢弃。非法或超限输出会先发出 error 再停止进程，exit 到达时应保留最初错误。Unicode 行分隔符仍是字符串内容。事件不重放，重新连接后应查询原生状态。",
  ],
  "PluginEvents.on": [
    "The event name determines the listener parameter type. Returns a Disposable; dispose() is idempotent. Unknown event names, non-function listeners and undeclared event permissions throw synchronously.",
    "事件名决定监听器参数类型。返回 Disposable，dispose() 可重复调用。未知事件名、非函数监听器和未声明的事件权限会同步抛错。",
  ],
  'PluginEventMap."file.opened"': [
    "Successful file-open metadata. See FileOpenedEvent.",
    "成功打开文件的元数据，字段见 FileOpenedEvent。",
  ],
  "FileOpenedEvent.id": [
    "Host-generated event identity, usable for deduplication.",
    "宿主生成的事件标识，可用于去重。",
  ],
  "FileOpenedEvent.path": [
    "File path relative to the current Space.",
    "相对当前 Space 的文件路径。",
  ],
  "FileOpenedEvent.timestamp": [
    "Time of the successful open, in Unix milliseconds.",
    "成功打开的时间，单位为 Unix 毫秒。",
  ],
  "PluginManifest.background": [
    "A separate Worker-style entry. network: true permits public HTTPS/WSS after approval; up to eight exact networkOrigins optionally restrict it. bluetooth: true grants the selected device, optionally narrowed by a service whitelist. Device IDs are chosen by the host. API 3.6 adds autoStart: true for approved startup on Space opening, and fileHistory: true for file-open metadata in the owner window and Space; fileHistory does not grant file contents.",
    "独立的 Worker 风格入口。network: true 经授权允许公网 HTTPS/WSS，可用最多八个精确 networkOrigins 收窄。bluetooth: true 授权选中设备，可用服务白名单限制。设备 ID 由宿主选择。API 3.6 支持 autoStart: true，经授权随 Space 打开自动启动；fileHistory: true 监听所属窗口和 Space 的文件打开元数据，不授予文件内容。",
  ],
  "PluginBackground.isRunning": [
    "Lite API 3.6. Returns true only for a ready, unrevoked run in the current window and Space. Does not start a background or prompt for permission.",
    "Lite API 3.6。仅当前窗口和 Space 存在已就绪、未撤销的实例时返回 true。不会启动后台或请求授权。",
  ],
  "BackgroundHost.spaceId": [
    "Lite API 3.6. Background modules access this host object through globalThis.ctx. Identifies the current Space, not a filesystem path.",
    "Lite API 3.6。后台模块通过 globalThis.ctx 访问宿主对象。此字段标识当前 Space，不是文件系统路径。",
  ],
  "BackgroundHost.instanceId": [
    "Unique to this run. Changes after stop/restart; remains stable when Views close.",
    "唯一标识本次运行，停止并重启后改变，关闭 View 不改变。",
  ],
  "BackgroundHost.events": [
    'Requires background.fileHistory: true and host approval. events.on("file.opened", listener) returns a disposable listener for successful file opens, with no initial snapshot or replay. Events contain metadata only and stop on revocation. See the background guide for counting rules.',
    '需声明 background.fileHistory: true 并经宿主授权。events.on("file.opened", listener) 返回可取消的成功打开监听，不提供初始快照或历史回放。事件仅含元数据，撤销后停止发送。统计口径见后台指南。',
  ],
  "BackgroundHost.storage": [
    "Requires storage.maxBytes. Uses the same plugin-private device-local binary store and quota as Views/actions. Shared across Spaces; use spaceId in keys when separation is needed. An ordinary read followed by an unconditional write is not a transaction. Lite API 3.11 adds opt-in storage.atomic: true for versioned reads and conditional writes; retry conflicts by rereading and replaying only the intended edit.",
    "需声明 storage.maxBytes。与 View/action 共用插件私有、本机二进制存储和配额。跨 Space 共享，需要区分时在键中包含 spaceId。普通读取后无条件写入不是事务。Lite API 3.11 可声明 storage.atomic: true，进行版本化读取和条件写入；冲突后应重新读取，并仅重放本次编辑。",
  ],
  "PluginManifest.fileTemplates": [
    "Static UTF-8 templates, up to 256 KiB each. The referenced document View must have a matching file/open placement.",
    "静态 UTF-8 模板，每个最多 256 KiB。引用的 document View 必须有匹配的 file/open 挂载声明。",
  ],
  "PluginManifest.description": [
    "An optional nonempty plain-text line, at most 1024 UTF-16 code units.",
    "可选的非空单行纯文本，最多 1024 个 UTF-16 代码单元。",
  ],
  "PluginBackground.start": [
    "Start the plugin background with host approval. Reuses an existing run.",
    "经宿主授权启动插件 background，已有运行实例时复用。",
  ],
  "PluginBackground.stop": [
    "Stop the current run and release its resources and grants.",
    "停止当前实例并释放其资源和授权。",
  ],
  "PluginBackground.requestDevice": [
    "Open the native BLE picker. Confirmation replaces the current run; cancellation leaves it running.",
    "打开原生 BLE 选择器。确认会替换当前实例，取消则保留。",
  ],
  "PluginBackground.postMessage": [
    "Send a raw JSON-compatible message; completion does not mean the background finished processing it.",
    "发送兼容 JSON 的原始消息；调用完成不代表 background 已处理完毕。",
  ],
  "PluginBackground.request": [
    "Send a request envelope and wait for a response with the same requestId. Rejects on timeout.",
    "发送请求封套并等待相同 requestId 的响应，超时会拒绝。",
  ],
  "PluginBackground.onMessage": [
    "Subscribe to raw messages from the current run. Dispose when the caller closes; resubscribe after restarting the background.",
    "订阅当前实例的原始消息。调用方关闭时释放订阅，background 重启后重新订阅。",
  ],
  "TextDocument.read": [
    "Read the current working-copy snapshot, including unsaved changes.",
    "读取当前工作副本快照，包含未保存的修改。",
  ],
  "TextDocument.observe": [
    "Return an initial snapshot together with a subscription to later changes.",
    "返回初始快照和后续变化的订阅。",
  ],
  "TextDocument.edit": [
    "Replace working-copy text when expectedVersion matches. A stale result leaves newer content intact.",
    "expectedVersion 匹配时替换工作副本文本，stale 结果不会覆盖较新的内容。",
  ],
  "TextDocument.save": [
    "Save the working copy. A disk conflict returns conflict and preserves the draft.",
    "保存工作副本；磁盘冲突时返回 conflict 并保留草稿。",
  ],
  "TextDocument.undo": [
    "Undo an edit and return the resulting snapshot.",
    "撤销编辑并返回结果快照。",
  ],
  "TextDocument.redo": [
    "Redo an edit and return the resulting snapshot.",
    "重做编辑并返回结果快照。",
  ],
  "PluginFileSystem.readText": [
    "Read file text, up to 2 MiB.",
    "读取文件文本，上限 2 MiB。",
  ],
  "PluginFileSystem.writeText": [
    "Write text, creating parent directories when needed.",
    "写入文本，按需创建父目录。",
  ],
  "PluginFileSystem.readBinary": [
    "Read file bytes, up to 16 MiB.",
    "读取文件字节，上限 16 MiB。",
  ],
  "PluginFileSystem.writeBinary": [
    "Write file bytes, up to 16 MiB.",
    "写入文件字节，上限 16 MiB。",
  ],
  "PluginFileSystem.delete": [
    "Delete a permitted file. Open working copies are protected with BUSY.",
    "删除有权限的文件，已打开的工作副本受 BUSY 保护。",
  ],
  "PluginFileSystem.rename": [
    "Move a regular file within the Space. Existing targets fail with ALREADY_EXISTS.",
    "在 Space 内移动普通文件，目标已存在时返回 ALREADY_EXISTS。",
  ],
  "PluginFileSystem.list": [
    "List permitted files; defaults to recursive, file-only listing. Use includeDirectories for directory trees.",
    "列出有权限的文件，默认递归且仅包含文件；目录树使用 includeDirectories。",
  ],
  "PluginFileSystem.stat": [
    "Read file metadata; return null if the file is absent.",
    "读取文件元数据，不存在时返回 null。",
  ],
  "PluginFileSystem.getUrl": [
    "Get a streaming media URL; omitting path uses the bound file where supported.",
    "获取流式媒体地址，在支持的绑定文件上下文中可省略 path。",
  ],
  "PluginFileSystem.watch": [
    "Subscribe to file or directory changes. Release the returned subscription when finished.",
    "订阅文件或目录变化，使用结束后释放返回的订阅。",
  ],
  "PluginStorage.list": [
    "List stored objects, optionally filtered by key prefix.",
    "列出存储对象，可按键前缀过滤。",
  ],
  "PluginStorage.read": [
    "Read object bytes, or null for an absent key.",
    "读取对象字节，键不存在时返回 null。",
  ],
  "PluginStorage.write": [
    "Write an object within the plugin's storage quota.",
    "在插件存储配额内写入对象。",
  ],
  "PluginStorage.delete": [
    "Delete a private stored object.",
    "删除私有存储对象。",
  ],
  "PluginStorage.readVersioned": [
    "Lite API 3.11; requires storage.atomic: true. Read bytes and their opaque current-bytes token together. Both are null for an absent key; an empty stored object has a non-null token. Tokens are stable for identical bytes, not monotonic revision numbers.",
    "Lite API 3.11，需声明 storage.atomic: true。同时读取字节和代表当前字节的不透明令牌。键不存在时两者均为 null；已存储的空对象有非 null 令牌。相同字节的令牌稳定，不是单调递增的版本号。",
  ],
  "PluginStorage.compareAndWrite": [
    "Lite API 3.11; requires storage.atomic: true. Compare expectedVersion with the current token and replace bytes in one host operation. A conflict returns applied: false and the current token without writing. Reread and replay the specific edit before retrying. The 4 MiB object limit and declared plugin quota still apply.",
    "Lite API 3.11，需声明 storage.atomic: true。在一次宿主操作中比较 expectedVersion 与当前令牌并替换字节。冲突返回 applied: false 和当前令牌，不写入；重试前应重读并重放本次编辑。仍受 4 MiB 单对象上限和插件声明配额限制。",
  ],
  "PluginFileMeta.read": [
    "Read the complete namespace object; a missing namespace returns an empty object.",
    "读取完整命名空间对象，缺失时返回空对象。",
  ],
  "PluginFileMeta.patch": [
    "Set or remove selected keys while preserving all other keys.",
    "设置或删除指定键，同时保留其他键。",
  ],
  "PluginSettings.get": ["Read a declared setting.", "读取已声明的设置。"],
  "PluginSettings.set": [
    "Set a declared setting from an ordinary action context.",
    "从普通命令上下文写入已声明的设置。",
  ],
  "PluginSettings.reset": [
    "Reset a setting to its declared default.",
    "将设置恢复为声明的默认值。",
  ],
  "HostUI.notify": ["Show a host notification.", "显示宿主通知。"],
  "HostUI.exportFile": [
    "Ask the host to export generated bytes; cancellation is a result, not a failure.",
    "请求宿主导出生成的字节，取消是正常返回结果。",
  ],
  "HostUI.openFile": [
    'Open an existing Space-relative file. The default target is `main`. Lite API 3.13 supports `openFile(path, { target: "sidebar" })` in standalone Views and ordinary actions. It opens the file in the right sidebar and keeps the main View active. Opening another file in the sidebar requires `workspace.files` read access.',
    '打开已有的 Space 相对路径文件，默认目标是主区域（`main`）。Lite API 3.13 的独立 View 和普通命令支持 `openFile(path, { target: "sidebar" })`，在右侧栏打开文件并保留主区域的 View。在右侧栏打开其他文件需要 `workspace.files` 读取权限。',
  ],
  "HostUI.openFileTargets": [
    'Supported locations for the current contribution. Check `ui.openFileTargets?.includes("sidebar")` before passing a sidebar target. Older hosts can omit this list and ignore the second argument. Omit the options to request the main editor on those hosts.',
    '当前贡献可用的打开位置。请求右侧栏前请检查 `ui.openFileTargets?.includes("sidebar")`。旧宿主可能省略该列表并忽略第二个参数。需要在这些宿主打开主编辑区时，省略 `options`。',
  ],
  "HostUI.navigate": [
    "Navigate to this plugin's declared page View. In Lite, omitting route reuses the same contribution's already open main page without disposing its iframe or changing its binding. Supplying any explicit route, including an empty string, creates a new binding and remounts. A different page contribution mounts normally. Stateful pages can update through existing subscriptions.",
    "跳转到本插件声明的页面 View。在 Lite 中，省略 route 会复用主区域已打开的同一贡献页面，不销毁 iframe 或改变绑定。显式传入任意 route（包括空字符串）会创建新绑定并重新挂载；不同页面贡献仍正常挂载。有状态页面可通过已有订阅更新内容。",
  ],
  "HostResources.listViews": [
    "List available file previews or saved Eidos views for a relative path.",
    "列出相对路径可用的文件预览或已保存的 Eidos 视图。",
  ],
  "HostResources.mount": [
    "Mount a host-rendered read-only resource in a rectangular element.",
    "在矩形元素中挂载由宿主渲染的只读资源。",
  ],
  "ResourceMount.refresh": [
    "Reload the referenced resource.",
    "重新加载引用的资源。",
  ],
  "ExplorerContext.read": [
    "Read the current explorer display state synchronously.",
    "同步读取当前目录树展示状态。",
  ],
  "ExplorerContext.watch": [
    "Subscribe to state changes without an initial callback.",
    "订阅状态变化，不触发初始回调。",
  ],
  "EidosSchema.listTables": [
    "List tables in the current Eidos file.",
    "列出当前 Eidos 文件中的表格。",
  ],
  "EidosSchema.readTable": [
    "Read the selected table's fields within the current file.",
    "读取当前文件中指定表格的字段。",
  ],
  "EidosTable.readContext": [
    "Read fields and saved-view information for the bound table.",
    "读取绑定表格的字段与已保存视图信息。",
  ],
  "EidosTable.readRows": [
    "Read a page of records from the bound table.",
    "分页读取绑定表格中的记录。",
  ],
  "EidosTable.aggregate": [
    "Aggregate records using field IDs and the selected metric.",
    "按字段 ID 和指定指标聚合记录。",
  ],
  "EidosTable.setViewConfig": [
    "Replace the saved view's plugin configuration. Merge retained keys before calling.",
    "替换已保存视图的插件配置，调用前应自行合并需要保留的键。",
  ],
  "EidosTable.openRecord": ["Open a record in the host.", "在宿主中打开记录。"],
  "EidosTable.watch": [
    "Receive invalidation hints; reread current data after a notification.",
    "接收失效通知，收到后重新读取当前数据。",
  ],
  "EidosConfig.read": [
    "Read this plugin's configuration and version for a table.",
    "读取指定表格中本插件的配置及版本。",
  ],
  "EidosConfig.write": [
    "Replace configuration if expectedVersion matches; a stale version fails with STALE_REVISION.",
    "expectedVersion 匹配时替换配置，版本过期会返回 STALE_REVISION。",
  ],
  "EidosConfig.watch": [
    "Subscribe to invalidation hints without an initial value. Notifications may include unrelated changes.",
    "订阅失效通知，不包含初始值；通知可能包含无关变更。",
  ],
  "PluginNetwork.read": [
    "Deprecated. Use global fetch; for byte ranges, send a Range header and verify a 206 response before consuming it. Retained for compatibility with existing plugins.",
    "已废弃。使用全局 fetch；读取字节范围时发送 Range 请求头，并在消费响应前检查状态码为 206。此接口仅为已有插件保留兼容。",
  ],
  "PluginConnections.isConfigured": [
    "Check whether the user configured the declared connection.",
    "检查用户是否已配置声明的连接。",
  ],
  "PluginConnections.request": [
    "Send a JSON request using host-managed connection credentials.",
    "通过宿主管理的连接凭据发送 JSON 请求。",
  ],
}
