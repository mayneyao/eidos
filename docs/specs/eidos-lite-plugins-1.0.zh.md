# Eidos Plugins — API 3.25

状态：源码树实现契约；可用性以已安装宿主为准

Plugin API：3.25.0

## 默认模型

独立 Eidos 文件视图可调用 `ctx.capabilities.askAgent(skillId, context)` 提议创建侧边对话草稿。Lite 会验证当前空间授权的插件包及其声明的 Skill，添加完整命令并预览上下文（1–12,000 个字符）。用户确认后才会添加草稿，不会自动发送。

Lite 插件可在清单 `ai` 数组中声明 `classify`、`generateImage`、`transcribe` 和/或
`translate`，数组至少一项、最多四项且不得重复；每个操作有各自的最低 Plugin API 版本
（`classify` 和 `generateImage` 为 3.22，`transcribe` 为 3.23，`translate` 为 3.25）。
每个 Space 必须对当前插件包哈希授权。非嵌入 View 和正在执行的动作可通过
`ctx.capabilities.ai` 调用已批准的操作。调用使用用户当前的分类或生图默认模型，
不允许插件覆盖模型或读取凭据。默认模型缺失时拒绝调用，不回退到聊天模型。
分类接收 JSON 对象状态与命名的 choice、score、bool 问题，返回同名答案。
生图接收文本提示和可选参考图，返回含 MIME 类型和 Base64 数据的图片列表。调用不会自动写回文件。
本地转写和翻译在本机运行；本地翻译见下文说明。

## Eidos 文件访问与附件

独立 Page 和 File View 可声明 `eidosFiles`，包含 `read`、`write` 和
`attachments` 标志，每项省略或为 `true`。至少声明一项，且 `write` 或
`attachments` 需要同时声明 `read`。这项声明要求 Plugin API 3.22.0 或更新版本。
在某个 Space 中批准当前插件包哈希后，`ctx.capabilities.eidosFiles`
即可访问该 Space 中已有的 `.eidos` 文件，无需每次打开 View 时再次询问。
安装或启用确认必须披露声明的 `.eidos` 与附件范围。禁用、卸载或更新插件会撤销授权。
嵌入 View、仅结果页面、extension、action、background 和其他宿主不提供 `eidosFiles`。

授权范围覆盖结构化 `.eidos` 访问及其关联 File 字段附件。它不授予普通非 Eidos Space
文件访问、原始 SQLite 连接、私有 `.eidos` 或 `.graft` 目录访问、模型权限或网络来源。
每次操作都重新校验启用状态、当前插件包哈希、安装哈希以及所属窗口和 Space。
路径必须相对 Space，并解析到无符号链接的普通本地 `.eidos` 文件。

`open({path})` 返回路径、文件 ID、修订版本，以及包含字段 ID、名称、类型、可写标志
和安全属性快照的表结构。`read({path, table, fields?, offset?, limit?})`
返回最多 100 行、总数、字段结构和读取时观察到的修订版本。使用准确的表名和字段名，
最多选择 48 个不重复字段。表超过 48 个字段时必须提供 `fields`。每行包含 ID
和按字段类型解码的值。File 字段返回附件元数据 `{id, name, mimeType, size}`，
不包含字节。Relation 与 multi-select 值为字符串数组。读取期间文件发生变更必须返回
`STALE_REVISION`。

声明 `write` 后，可通过 Eidos Runtime 调用
`createTable({path, expected, name, fields?})`、
`addField({path, expected, table, field})`、
`insert({path, expected, table, values})`、
`update({path, expected, table, rowId, values})` 和
`delete({path, expected, table, rowIds})` 进行行与有限结构修改。
每次写入都必须携带最近一次成功读取或写入返回的 `fileId` 与 `revision`。
宿主必须在提交前校验身份和修订版本，不一致时以 `STALE_REVISION` 拒绝。
`createTable` 接受 0–16 个可写简单字段（`addField` 添加单个字段），类型限定为 `text`、`number`、`integer`、
`checkbox`、`date`、`datetime`、`url`、`select`、`multi-select`、`rating`、
`file` 和 `relation`。Relation 字段必须提供 property。不提供 Formula/Lookup 创建、
字段更新以及表或字段删除。行写入最多包含 48 个字段，编码值或 JSON 总计最多 4 MiB。
`delete` 接受 1–100 个不重复行 ID。成功的行修改返回行 ID 或删除数量及新的修订版本。

声明 `attachments` 后，可通过
`readAttachment({path, table, rowId, field, index?, variant?})`
读取一个 File 字段附件。默认索引为 0，最多访问前 8 个条目。`variant`
默认 `original`，对本地受管附件返回元数据及最多 16 MiB 的已校验 Base64 字节，
或返回规范内联图片的已校验字节（按文件格式最多 1 MiB）。`eidosFiles` 不抓取远程
`https:` 链接，请求会以 `UNSUPPORTED_API` 失败。`thumbnail` 返回宿主为本地或内联
图片生成的栅格缩略图，最大 128 KiB；不支持的媒体可能失败，调用方必须回退到附件
名称。`read()` 返回的行不包含附件字节。

同时声明 `write` 与 `attachments` 时，`insert` 和 `update` 可将 File 字段设置为最多 8 个
`{name, data}` 输入，使用规范 Base64。同一行新增附件总计最多 16 MiB。宿主检测实际媒体类型，
并将字节导入受管附件存储。修订版本检查、附件导入和行修改在同一 Space 修改闸门内执行。
若校验或行修改失败，新导入的文件会被移除，避免留下孤立附件。

## 参考图生图

`ctx.capabilities.ai.generateImage({prompt, references?})` 可附带 1–4 张参考图
`{mimeType, data}`，仅支持 PNG、JPEG、WebP 或 GIF，合计最多 16 MiB。
所选默认生图模型必须接受图片输入，否则调用以 `DEPENDENCY_MISSING` 失败，
不回退到其他模型。

批准 `ai` 声明后，使用当前默认模型的调用受该授权覆盖。向外部模型提供商发送任何带参考图的
请求前，宿主必须针对该次调用单独征求确认，用户拒绝时不得调用提供商。确认必须披露提示词、
参考图数量和可能产生的费用。纯文本生图不显示这项逐次确认。插件不能覆盖模型、读取凭据
或自动写回文件。

## 本地插件翻译

Lite API 3.25 在清单 `ai` 数组中新增 `translate`。声明该操作的插件必须要求
Plugin API 3.25.0 或更新版本。`translationStatus` 不是清单操作，绝不能在 `ai` 中声明。
仅声明 `ai: ["translate"]` 即同时授予
`ctx.capabilities.ai.translate({source, target, text, signal?})`（返回
`Promise<{text: string}>`）与
`ctx.capabilities.ai.translationStatus({source, target})`（返回
`Promise<{status: "ready" | "disabled" | "download-required"}>`）。
状态查询不需要单独的清单声明。非嵌入 View 和正在执行的动作在按 Space 批准当前包哈希后，
均可调用这两个操作。不提供 Lite API 3.25 或 `ai` 能力的宿主必须在兼容检查中拒绝该声明。

`source` 和 `target` 必填，必须是不同的、受支持的小写语言代码，取自 Lite 的 82 种
TinyTranslate 语言包。不支持自动语言检测，`"auto"` 不是有效代码。`text` 必须是非空字符串，
且不得超过 50,000 个 UTF-16 代码单元。不支持或相同的语言代码以及无效文本必须以
`INVALID_REQUEST` 拒绝。

`signal` 是可选的调用方沙箱内标准 `AbortSignal`，绝不能被序列化到宿主。
传入已中止的信号或在等待期间中止时，以 `CANCELLED` 拒绝。中止会停止调用方等待；
正在执行的本地 worker 可能仍会完成当前片段。沙箱 RPC 方法名为 `ai.translate` 和
`ai.translationStatus`。对于直接的 View 或动作请求，每个 RPC 的 `params` 值就是载荷对象
（`{source, target, text}` 和 `{source, target}`），不是包装对象，键与 JavaScript 输入相同，
但不包含 `signal`。既有的表格动作调用封套通过 `args` 携带该对象。

翻译只在本机进行。Lite 在本机 worker 中使用内置 TinyTranslate WASM 运行时和本地缓存、
经哈希校验的语言包处理文本。文本绝不发送到远程模型、服务商或网络服务。插件调用不得
下载模型、获得网络权限、选择其他模型，也不得回退到其他语言对、本地模型或云端服务。
本地翻译关闭或该有向语言对的已校验语言包缺失时，`translate` 必须拒绝，且不得抓取或下载
任何内容。`translationStatus` 在 Lite 的实验性本地翻译偏好关闭时报告 `disabled`，
在已开启但该语言包缺失或未通过校验时报告 `download-required`，仅在已开启且语言包齐全时
报告 `ready`。只有用户可以在 Lite 设置中开启本地翻译、选择语言对并下载语言包。
翻译失败按现有 PluginError 约定拒绝 Promise：输入无效或语言代码不受支持／相同时返回
`INVALID_REQUEST`；本地翻译关闭或语言包未通过校验或缺失时返回 `DEPENDENCY_MISSING`；
本地翻译繁忙时返回 `BUSY`；调用方中止时返回 `CANCELLED`；其他本地推理或模型失败返回
`IO_ERROR`。

## 并发活动

API 3.21 的指标观察者可以收到当前选中主会话的 `selected`、已计量请求的
`startedAt` 和进行中请求的 `pending` 样本。样本包括请求开始时间 `startedAt`、
采样时间 `sampledAt`（均为 Unix 毫秒）和估算输出 Token 数 `output`。
观察范围限于同一窗口和 Space。结果视图仅能观察来源会话。只有获批并声明
`agent.sessionTitles: true`、指标权限和最低 API 3.21 的插件才能收到可选的
`title`（最多 120 个 UTF-16 码元）。授权时必须说明标题可能包含用户消息文本。

## 实验性 Agent 数据库

API 3.20 允许插件声明 `agent.database`。必须提供页面和已声明的 Agent 工具 ID
作为 `handler`。可选的 `context`、`completed` 只能为 true。独立页面可使用
`ctx.capabilities.agentDatabase` 查询状态、申请连接、发送请求和断开连接。
宿主须经用户确认，按空间、插件版本哈希、文件路径和文件 ID 限定授权。只支持空间
根目录中的专用 .eidos 文件。禁用或断开后不可访问。工具结果可能发送至模型。

处理程序在工具沙箱中接收 schema、page、context、completed 或 tool 事件。schema
返回表名到字段定义的映射，默认 Name 为文本标签，其他字段使用 null 表示文本或
目标表名表示正向多值关联。其余事件接收文本及关联字段快照（最多 8 张表，每表
1000 行，共 400000 字节的行数据）。返回 result 及可选的 changes 数组。每次至多
20 次顺序行操作，每项通过 Runtime 校验版本，整组不保证原子性。

上下文和完成事件分别授权，默认关闭。普通提问可传入最多 8192 个字符。上下文事件
只读，最多取前四个处理程序，等待 1.5 秒，单个结果截取 2000 字符，总计 4000 字符，
作为非可信数据暂时加入本轮请求。写入模式下成功完成的普通对话可发送最后的用户和
助手可见文本（各最多 8192 字符）以及会话和消息 ID。委派任务不触发这两类事件。

## 请求用量

API 3.22 的用量观察插件还可获得每次请求的 `costUsd` 和 `costSource`。优先使用
供应商返回的费用（`provider`），其次使用 Pi 估算值（`catalog`）。缺少价格表示未知。
会话 `cost` 覆盖当前分支全部有效的主对话请求，包括最近 128 条以外的请求。
`usd` 是已知费用的美元合计，`measured` 为有效请求数，`priced` 为已知费用的请求数，
`reported` 为供应商返回费用的请求数。工具和子任务的独立费用不计入，估算值可能与账单不同。

从 API 3.19 开始，已获授权并声明 `agent.metrics` 的活动观察插件可通过
`AgentSessionActivity.requests` 获取当前分支最近 128 条有效的主会话模型请求用量。
每条记录含序号、触发类型（first、tool、follow、other）、未缓存输入、缓存读取、缓存写入和输出 Token 数，可选模型标识和耗时（毫秒）。错误、中止或缺少有效输入统计的请求不计入。该字段不含消息正文、工具参数或结果。缺少统计时不得推断命中率。

可选的 `ttftMs` 估算从请求开始到工作进程收到首个非空文本、推理或工具参数增量的毫秒数。该指标仅在当前工作进程中保留，恢复历史时可能缺失。

## 对话草稿提议

最低 API 3.18.0 下，声明 `ui.view` 的工具可以设置 `ui.draft: true`。
已授权的结果与会话绑定后，页面可调用 `await ctx.binding.result?.proposeDraft?.(text)`。
宿主确定目标空间和会话。草稿能力不暴露这些标识，也不需要活动观察授权。

传入非空纯文本，最多 8192 个 UTF-16 代码单元。宿主拒绝以斜杠开头的命令、
除制表符和换行外的控制字符，以及双向文本覆盖或隔离控制符，并去除首尾空白。
调用成功只表示宿主已收到请求。用户审阅时，宿主忽略后续提议。
用户可取消或将所见文本追加到可见的原会话输入框。编辑队列消息时无法追加。
该方法不能读取草稿、发送消息或获知用户的审阅结果。

## 交互式工具结果

最低 API 3.17.0 下，`agent.tools[].ui.view` 可指向同包的导航页面。保留摘要字段，
以便无法打开页面时仍可阅读。JSON 对象产生摘要后，用户可在消息内或侧栏打开视图。
宿主校验原包哈希、授权和工具与页面的对应关系，将最多 64 KiB 的 JSON 解析后交给页面。
`ctx.binding.result.tool` 标识工具，页面应将 `result.value` 当作不可信输入校验。
已授权观察活动时，宿主可提供 `result.sessionId`，活动范围仅限该会话。
没有会话时结果页无法观察活动。固定标签只在工作区偏好中保存页面入口，不保存结果数据。

## 指标与工具界面

以下声明要求最低 API 3.16.0。独立页面同时声明 `agent.observe: true` 和
`agent.metrics: true` 并按包哈希授权后，可在步骤中取得可选的主轮次模型标识
`model`、工具标识 `toolName`、宿主接收时间 `timestamp`（Unix 毫秒）与结束时的
`duration`（毫秒）。历史重建不提供时间。会话可包含实时 `context`
（`tokens` 可为空、`contextWindow`、`compacting`），以及最近就绪时 Pi 统计的
`usage`（`input`、`output`、`cacheRead`、`cacheWrite`、`total`，单位为 Token）。
上下文可能是估计值。未声明指标时不得返回这些字段。识别出的网页工具可带
`web: true`，未提供时按原有类别处理。

工具可声明 `ui`，包含 `title`（最多 64 字符）、可选的执行中状态 `status`
（最多 80 字符）和 1–8 个 `fields`。每项用唯一 `key` 选取结果顶层的字符串、
布尔或数字，配以 `label`（最多 48 字符）。键以英文字母开头，可含英文字母、
数字、下划线及连字符，最多 64 字符。宿主将值作为纯文本渲染，最多 256 字符。
无匹配字段或调用失败时不显示卡片。卡片仅在原会话中展示，不进入观察接口。

## Agent 活动

Lite API 3.15 支持可选的 `agent.observe: true`。插件需包含页面视图，最低 API 为 3.15.0，
可以不声明工具和技能。只有在当前 Space 启用并按安装包哈希授权的独立页面才能使用
`ctx.capabilities.agent.onActivity(listener)`。Promise 返回可释放的订阅，关闭页面即停止订阅。

每次通知替换当前窗口、当前 Space 已打开会话的快照。每个会话包含 ID、通道、运行状态和
最近最多 128 个步骤。步骤包含序号、本地调用编号、父任务调用编号（主任务为零）、类别和状态。
从历史消息还原的步骤仅表示顺序，无法还原实际用时与并发关系。宿主必须排除消息正文、
参数、结果与文件路径。此能力不提供执行控制或原生扩展权限。

## Agent 工具与技能

Lite API 3.14 支持可选的 `agent` 声明。`tools` 和 `skills` 各最多 16 项，合计至少一项。
每组内的 `id` 唯一，采用小写短横线命名，最长 32 个字符，`description` 最长 512 个字符。
参见 [图片查看器](../../packages/plugin-sandbox/examples/lite-image-info/plugin.json)。
插件需在当前 Space 启用，并按 Space 和安装包哈希获得授权。委派任务不加载这些能力。

工具声明 `id`、`description`、打包模块 `entry` 和可选的 `extensions`，后者必须在插件的
File View 打开方式中声明。每次调用启动独立的 QuickJS 沙箱，无设备和网络授权。
`onmessage` 收到 `{data: {id, input, file}}`，input 为最多 8192 个字符的字符串。
未声明扩展名时 file 为 null。匹配的文件必须在当前 Space 内对 Agent 可见且不超过 16 MiB。
`path` 为相对路径，`size` 为字节数，`header` 为前 64 KiB 的字节数组。
首次通过 `postMessage` 发送的 JSON 值为结果，最多 64 KiB。

技能声明 `id`、`description` 和最长 64 KiB 的 Markdown 正文 `body`。
显式调用 `/plugin:<插件 ID>:<技能 ID>` 时注入正文。以上声明均不授予原生 Pi 扩展权限。

本文为信息性中文说明，[英文规范](./eidos-lite-plugins-1.0.md)为准。

## 在右侧栏打开 Space 文件

Lite API 3.13 支持 `ctx.capabilities.ui.openFile(relativePath, { target: "sidebar" })`。
省略目标或显式传入 `"main"` 都等同于原来的单参数调用。Lite 声明
`ui.openFile.sidebar` 兼容特征。可选列表 `ui.openFileTargets` 仅在非嵌入式 Lite
View 和普通命令中包含 `"sidebar"`。公开此列表及 `openFile` 的宿主必须拒绝不支持的目标。
旧宿主可省略列表并忽略第二个参数。支持旧宿主或其他上下文的插件必须在请求右栏前检查该列表。
依赖此能力的插件须声明最低 API 3.13.0。

请求目标必须是调用方当前 Space 内的已有文件。宿主校验 Space 相对路径、
拒绝受保护路径和符号链接，打开绑定文件之外的文件需要 `workspace.files` 读取权限。
Lite 接受请求后，在所属窗口的右侧栏打开文件，同时保留主区域的 View、导航和状态。

## 原子私有存储

Lite API 3.11 新增 `storage.atomic: true`，须声明最低 API 3.11.0，且宿主提供
`storage.atomic` 兼容特征。它沿用私有存储授权、配额、单对象 4 MiB 和最多 25000
对象限制，不增加原生执行权限。不提供该特征的宿主须拒绝此声明。

`readVersioned(key)` 一致地读取 `{ data: Uint8Array | null, version: string | null }`。
`null` 表示对象不存在；零字节对象的数据与 token 均非 null。token 是当前字节的
不透明身份，跨宿主重启稳定，不能当作递增计数或权限证明，也不应解析其内容。

`compareAndWrite(key, expectedVersion, data)` 在同一原子操作中比较 token、检查配额并
以临时文件重命名替换数据。成功返回 `{ applied: true, version }`；冲突返回
`{ applied: false, version }`，不得写入。规范化后的同一存储目录必须由所有存储实例、
窗口及 View/action/background 共用临界区；普通 write/delete 和跨 key 配额检查也须
进入同一区域，不能插入比较与重命名之间。失败、撤权和无效请求须释放临界区且不替换
数据。范围限于同一拥有者宿主进程，不覆盖其它进程直接修改文件。

插件遇到冲突应重读最新快照，仅重放本次用户意图，不能拿旧的完整状态覆盖新数据。
此能力不改变后台或 sidecar 的所有权与生命周期。

## 本机原生 sidecar

Lite API 3.8 支持 `sidecar: { command, args? }`。`command` 是可执行文件名，
只能包含 ASCII 字母、数字、点、下划线和连字符，不能是路径或 shell 表达式。
最多 64 个参数固定在插件包内。源码和插件包不携带原生程序；Lite 只在绝对 PATH
目录及标准用户、系统程序目录发现已安装的程序，当前 Space 不参与程序查找。
声明此能力的插件必须要求 API 3.8.0 或以上。CLI Serve 和移动端不提供该能力。

页面和文件 View 使用 `ctx.capabilities.sidecar.status/start/stop/send/onEvent`。
嵌入资源及 extension 不可使用。查询状态和订阅事件不启动、下载或安装程序。
启动必须由原生宿主确认，展示解析后的程序路径、固定参数、工作目录和系统权限。
程序已能解析时，可将授权纳入明确的安装或启用确认；否则首次使用时请求授权。
授权必须按 Space 和精确插件包哈希持久保存，并绑定程序路径、解析目标、文件内容、
参数及规范 Space 根目录。宿主重启后可复用未变化的授权；程序身份缺失或变化时重新
确认。安装时无法解析的程序不能预先授权。禁用或卸载撤销授权。
原生程序属于 JavaScript 能力沙箱之外的可信代码，原有文件和网络声明不能限制它。
宿主提供规范化的 Space 根目录作为 cwd，并且不通过 shell 启动。

每个窗口、Space、插件及包版本拥有一个进程。关闭 View 只取消订阅，重新打开可
连接同一进程。停止、撤权、更新插件、关闭窗口或 Space、退出宿主会取消待启动请求
并清理所拥有的进程组或进程树。启动确认最多等待五分钟；取消后的迟到确认不能启动
程序。新运行必须核对已有授权或重新请求确认；安装和启用确认本身不会启动原生程序。
停止运行不撤销授权，不隐含自动启动或崩溃重试，停止不会撤销已发生的修改。
原生程序修改 Eidos 数据必须使用规范 Runtime 操作；原生执行本身不能强制该约定。

`send` 向 stdin 写入单条 JSON 和 LF；stdout 仅以 LF 分隔 JSON，U+2028/U+2029
仍是字符串内容。事件包括 `message { data }`、`stderr { text }`、
`error { message }` 和 `exit { code, signal }`。stdin 单条记录包含 LF 最多 1 MiB，
待写 stdin 包含本次新记录最多 4 MiB。stdout 接受 CRLF；JSON 记录默认最多 1 MiB，
按不含 CRLF 的 UTF-8 字节计算。stderr 每秒超过 1 MiB 的部分丢弃。
调用方负责取消订阅和丢弃过期异步结果。每次操作重查 Space、启用状态和包版本。
启动成功仅表示系统接受程序，协议就绪由插件判断。Agent 工具审批与启动确认独立。

API 3.12 新增仅在 manifest 声明的 `sidecar.maxOutputFrameBytes?: number`。
声明该字段必须要求最低 API 3.12.0；Lite 提供 `sidecar.outputFrameLimit` 能力，
CLI Serve 和移动端不得宣称支持。值必须是 1 至 16777216（含端点）的安全整数，
仅替换 stdout 单条记录上限，缺省仍为 1048576 字节。运行时启动覆盖不得传入或修改
该值。stdout 每个一秒窗口的总字节预算包含分隔符，必须为
`max(16777216, 2 * outputRecordLimit)`，默认 16 MiB、最大 32 MiB。stdin、
待写 stdin 和 stderr 预算不变。因此精确 16 MiB 的 JSON 记录加 CRLF 仍可传输，
总输出另受明确的有限预算约束。

非法 JSON、超过声明或默认上限的记录、超过 stdout 总预算的输出，必须发出 `error`
并终止所属进程。致命错误后宿主必须丢弃待解析输出，不得继续解析后续记录，也不得用
不完整记录错误覆盖最初原因。消费者必须在后续 `exit` 到达时保留原始传输错误，
拒绝待处理请求，并允许用户显式重新连接。此能力不表示截断历史、无界缓冲或自动重启。

API 3.9 新增 `sidecar.configurable?: boolean`，声明该字段须要求 API 3.9.0
或以上。仅显式设为 `true` 的插件可通过 `start({ command, args })` 替换默认启动
配置。覆盖命令须为可执行文件名或绝对路径，不得为 shell 表达式或相对路径，也不能
指向 Space 内的程序。参数最多 64 个，每个不超过 8192 个 UTF-16 码元且不含 NUL。
宿主须按实际程序与参数重新审阅并持久保存精确授权；安装时同意默认配置不等于同意
任意覆盖。未声明该能力的插件须拒绝覆盖，工作目录与环境变量仍由宿主管理。
`status().launch` 返回正在运行或等待启动的实际 `{ command, args }`。已有进程时
用不同配置启动须报错并保留原进程。`stop()` 须等待进程退出或启动取消后才完成，
确保用户应用配置时能够安全启动替代进程。

## 多语言

API 3.7 支持 `i18n: { defaultLocale, messages, readme? }`。`messages` 将规范
BCP 47 语言标签映射到本地 `.json`，`readme` 映射到本地 `.md`。每组映射必须
包含默认语言，支持 1–32 种语言。路径以 `./` 开头，不得越过源码根目录、经过
符号链接或包含父级跳转、URL、查询与片段。资源为 UTF-8，每个最多 1 MiB。
消息文件最多包含 4096 项字符串，key 匹配 `[a-zA-Z][\w.-]{0,127}`，值最多
4096 个 UTF-16 单元且不含控制字符；允许空译文。

完整的 `%key%` 展示字符串引用消息。支持插件名称与描述、视图/动作/格式化器/
hook/文件模板标题、设置标题与说明（含视图配置）、连接标题。ID、路径、权限、
URL、默认值和枚举值不翻译。默认词典必须包含所有被声明引用的 key，检查和解包
拒绝缺失项。普通字符串和没有 `i18n` 的旧插件保持原样。

宿主传入已解析的界面语言，依次匹配精确标签、语言与文字体系、基础语言、插件
默认语言。中文区分简繁体，不跨文字体系匹配，除非作者明确指定这样的默认语言
或提供通用 `zh`。短消息逐项回退；README 整篇选择，不混合不同语言段落。
因缺少当前语言而使用默认文档时，宿主提示实际语言；不猜测旧文档的语言。

视图、扩展、命令调用、表格动作发现和执行上下文提供 `ctx.i18n`：`locale`、
`t(key, values?)`、`onDidChangeLocale(listener)`。插值仅替换 `{parameter}`
命名参数，不解释 HTML、复数或 ICU；运行时缺失 key 返回 key。监听返回可释放
订阅。语言切换更新已挂载页面，不重挂载、不改路由、不重启后台；命令和表格动作
保留开始时的语言。后台不提供此展示 API。原始 manifest 与包哈希不因语言改变。

多语言插件要求 `requires.pluginApi >= 3.7.0`，使用格式 3 安装包：
`{ format: 3, manifest, modules, resources }`。`resources` 仅包含声明的资源路径
及其 UTF-8 内容；拒绝额外、缺失和超限资源，压缩及解压总量仍限 16 MiB。
继续支持格式 1、2。资源参与源码监听和修订哈希；旧宿主拒绝新格式。

已安装插件读取当前安装版本的文档；市场读取经过校验和验证的发布包，按不可变包
哈希缓存，再在包内选择语言。旧插件 README 使用发布 tag 和包哈希缓存，不读取
可变分支；安装版本与市场版本不同时，不替换为其他版本文档。市场工具从同一组包内
词典生成本地化展示元数据。Markdown 仍由宿主净化；相对图片不会因文本资源声明
而自动打包。

## Background 宿主服务

API 3.6 接受可选的 `background.autoStart: true`。Lite 在打开 Space 或启用插件时
尝试启动已启用的插件，复用显式启动的单例和权限。授权必须说明自动启动，并绑定
Space 和精确插件包哈希。禁用撤销授权，更新后需重新审阅。明确的安装或启用确认可
覆盖后台授权，并必须说明网络、文件历史和私有存储权限。按需启动的后台也必须保存
相同的 Space 与包版本授权，不要求声明 autoStart；取消确认不得留下授权。手动停止或失败不得导致
本次 Space 会话内自动重试。关闭 Space 结束运行，不恢复内存或自动授权蓝牙设备。

`ctx.events` 是后台的宿主事件入口，第一版仅支持 `file.opened`。事件名决定回调参数类型。未知事件、非法监听器或未声明的权限会同步抛错；订阅不会启动后台。每次订阅独立取消，一个监听器抛错不影响其他监听器。事件仅实时交付，不持久化或重放；后台停止时全部监听随之销毁。View 和 action 暂不提供此接口，通过现有 background 消息 API 获取后台状态。

Lite API 3.6 在 background 模块注入 `globalThis.ctx`（`BackgroundHost`）。
`spaceId` 标识当前 Space，`instanceId` 唯一标识本次运行。
显式声明 `background.fileHistory: true` 后，`ctx.events.on("file.opened", listener)` 监听
所属窗口和 Space 中成功的文件打开。事件包含宿主生成的 `id`、Space 相对路径
`path` 和 Unix 毫秒时间 `timestamp`。宿主必须在后台授权中说明路径和时间的访问，
排除内部受保护目录，拒绝子框架报告，并在发送前重新验证窗口、Space 和插件版本。
打开失败、读取内容、资源预览和 View 重渲染不产生事件。仅已运行且授权的后台接收
事件，不回放历史、不自动启动。取消订阅移除监听；撤销授权或停止后台结束发送。
此权限不授予文件内容或文件系统访问。

声明 `storage.maxBytes` 后，后台 `storage` 复用插件私有二进制对象 API 和配额。
宿主必须验证当前授权，与 View/action 的存储操作串行执行，原子替换写入对象，
并在撤销后拒绝写入。存储属于当前设备和插件，跨 Space 共享；读改写不构成事务，
插件应按需划分键。定时器不提供持久化保证，停止时尚未保存的数据可能丢失。
`background.isRunning()` 不得启动后台或请求授权。私有宿主服务消息不得送到应用消息监听器。

## 蓝牙授权

`background.bluetooth: true` 申请访问用户明确选中设备的 GATT 能力，不授予其他设备访问，
也不自动连接。`background.bluetooth: { services: [...] }` 可收窄到指定服务。
服务条目未声明操作字段时允许设备支持的 read/write/notify；声明任意操作字段后，
只允许值为 `true` 的操作。Manifest 禁止指定设备 ID。普通启动不授予任何蓝牙设备。
宿主在选择设备时说明通用设备访问范围，运行停止时撤销授权。取消选择保留当前运行，
确认设备替换运行。设备实际能力与 BLE GATT 传输限制仍然有效。

## Worker Fetch

要求 API 3.5 或更高版本的 Lite 插件，在 page/file View 和普通命令中使用宿主代理的全局
`fetch`。Background 提供相同的 Worker 风格接口：Request、Response、Headers、Blob、File、
FormData、URLSearchParams、Body 方法、可读响应流与 AbortSignal。
CLI Serve 保留浏览器网络契约，不声明 API 3.5；较旧要求的 Lite 插件保留原有浏览器网络行为。

View 和命令使用 `browser`，background 使用 `background` 声明网络能力。
`network: true` 申请公网 HTTPS 访问（background 同时支持 WSS），需要宿主明确授权。
可选的 `networkOrigins` 白名单优先收窄授权，空数组禁止所有地址；白名单也可单独使用。
两者均省略时禁止网络。`browser.network: true` 要求 API 3.5 或更新版本。
两个环境不相互授权。宿主校验初始 URL 和每次重定向、固定已验证的 DNS 地址、拒绝私有及保留地址、
过滤禁止的请求头、跨 origin 重定向时去除凭据，并隐藏响应 Cookie 头。
这里没有浏览器 CORS 检查、Cookie jar、登录会话、持久 HTTP 缓存或 Service Worker。
Request 的 credentials/cache/referrer 选项不授予浏览器环境权限，Authorization 是显式请求数据。
启用宿主 fetch 的 View 通过 CSP 阻断外部直连；其中的 Blob Worker 不获得宿主 RPC 通道。

`fetch` 收到响应头即返回。HTTP 错误码仍返回 Response，网络失败才拒绝 Promise。
`redirect: manual` 返回 opaque redirect 响应。SHA-256/384/512 integrity 在暴露响应前校验，
因此需要缓冲。Body 只能消费一次，clone 使用流 tee 语义。响应流按需从宿主读取，数据块和队列有界，
收到响应头后仍可取消。关闭 View 或结束命令会关闭其 fetch，不停止独立 background；
停止 background 会关闭其网络资源。

宿主可设置资源限额。当前上传（包括 ReadableStream 输入）先缓冲，最多 1 MiB；响应流不再受
旧的 1 MiB 响应总量限制。QuickJS 的缓冲读取方法最多 16 MiB，还受 JS 堆和单轮 CPU 预算限制。
网络块最多 16 KiB，每个调用方最多 16 个 fetch 资源，background 与 WebSocket 共享限额。
请求头最多 128 个，总计 32 KiB。等待响应头、读取等待和未消费 body 的空闲截止时间均为 30 秒；
持续活跃的流可运行更久。调用方必须消费或取消 body。这是 Worker Fetch 接口契约，
不代表完整浏览器行为或已通过全部 WPT。

最终响应头的 30 秒截止时间包含 DNS、连接和整个重定向链，重定向不能重置期限。

## Background 启动与输出

首次启动授权可取消，最多等待五分钟，不计入普通命令的执行期限。就绪前停止、撤销授权
或关闭发起调用的页面/命令会取消启动，迟到的确认不能创建进程；就绪后后台独立于调用方。

输出没有生命周期累计字节上限，单帧仍最多 1 MiB。QuickJS 宿主在每个一秒窗口允许
16 MiB 消息，超限终止运行；日志独立限制为每窗口 1 MiB，超额日志丢弃，不终止运行。
Node SDK 另限制每条输出管道为每秒 32 MiB，并保证帧组装有界。

## 文件 hook

API 3.3 支持声明 `hooks: [{ id, title, event, extensions, access? }]`，事件为
`document.saved` 或 `file.renamed`。需要 extension 入口和
`requires.pluginApi: "3.3.0"` 或更高版本。插件在 activate 中调用
`capabilities.hooks.register`，并把返回的 disposable 加入 subscriptions。

处理器收到 `{ event, settings, signal }`。event 包含 type、operationId、source、
Space 相对 path 和 `document: { text, version }`；保存事件另有 previousText，
重命名事件另有 previousPath。宿主只在本地操作成功后触发，不在打开、安装、启用、
接收同步或应用 hook 修改时触发。写 hook 返回当前文档的 `{ text?, name? }`；
name 必须是保留扩展名及目录的可跨平台叶文件名。hook 不提供文件系统、数据库或网络 API。

宿主校验字段、2 MiB 文本限制、文件名、当前版本、同名冲突和插件启用版本，隔离执行、
限制时间并释放资源；原生 QuickJS 限制为 32 MiB 内存。失败或过期计划保留原本已成功的保存或重命名。
插件按 ID 排序、内部按声明顺序执行，第一个有效写计划生效。
重命名维护 Markdown 引用，引用文件按版本校验并保留未保存草稿；编辑器跟随新路径，
不得重建或丢弃期间输入。桌面使用独立沙盒 renderer，移动端使用独立 QuickJS；
hook 代码不应依赖 DOM、浏览器或 Node 全局对象。
Lite 支持可编辑文本文件，Android 和 iOS 支持 `.md`、`.markdown`；CLI Serve 不支持。
禁用停止后续触发，启用不批量修改已有文件。Lite API 为 3.3.0，CLI Serve 为 3.0.0。

本文定义 Adapter / UI 边界的插件接口。Eidos File 格式与数据语义由对应规范定义。
英文文档是唯一规范性版本；本文为中文参考。

## 1. 目标与公共模型

### 文件模板与资源组合

Lite API 3.2 支持可选的 `fileTemplates`，每项包含 `id、title、extension、view、content`。
模板必须引用具有 document 能力、且 file/open 扩展名匹配的 file View。
内容为最多 256 KiB 的静态 UTF-8 文本，`.eidos` 为保留扩展名。
宿主只展示已启用插件的模板，由用户选择名称和目录，以不覆盖方式创建并打开声明的 View；创建时不执行插件代码。
Android 和 iOS 接受插件包中有效的模板声明，并通过关联的 `file/open` 入口打开已有文件。
从模板创建文件由 Lite 提供。

具有 Space 文件读取权限的 file View 可获得 `ui.resources.listViews(path)` 和
`ui.resources.mount(element, source)`。source 为 `{ kind: "file", path }` 或
`{ kind: "eidos-view", path, tableId, viewId }`，路径相对于绑定文件解析，必须留在当前 Space 内并通过宿主文件系统边界检查。
file source 可指定 editor，值为匹配且已启用的插件的 pluginId/viewId 或 "builtin"；省略时使用内置预览。
普通文件的 listViews 返回 { kind: "file", editor, name, type }，来自已启用且匹配的 file/open 声明及内置预览。
Eidos 文件仍返回表和已保存视图的 ID、名称及类型。宿主必须在挂载时重新验证指定插件，以只读方式渲染，并随父资源释放。
挂载返回具有 refresh 方法的可释放句柄。
这些能力可选，目前由 Lite 提供。

宿主在受信任表面渲染资源，并按容器和插件视口裁剪。支持普通矩形布局和滚动裁剪，不支持旋转、变换或任意重叠的交互浮层。宿主必须在最近打开的原生 HTML popover 下裁剪资源，使一个矩形菜单可浮在资源上方而不改变布局；常驻控件应放在资源容器外。
当挂载容器的计算样式为 `pointer-events: none` 时，宿主必须让资源表面忽略指针输入，使布局编辑中的拖拽可以经过资源区域；恢复样式后恢复交互。
文件文档视图必须通过宿主文档保存操作支持 Cmd+S / Ctrl+S。视图未接管快捷键时由沙箱提供默认处理。Lite 将工作台和嵌入资源中的保存快捷键转发到外层文件视图；接管快捷键的视图必须先提交待处理编辑再保存。
插件不会收到子视图 URL、票据、Runtime 会话或其他插件的能力，沙箱继续使用 `frame-src 'none'`。
组合默认只读，每个父视图最多 12 个资源且只支持一层。普通文件使用文本、Markdown、图片预览；不支持嵌套 dashboard。
Eidos 资源复用已保存视图及 Runtime 查询语义。目标插件必须独立启用，收到 `presentation.mode: "embedded"`，不能通过组合获取写权限。
关闭父视图或释放资源时关闭子插件实例，撤权使界面不可用。缺失引用和错误只影响对应卡片；刷新失败保留旧内容。
Eidos 视图响应 Space 更新通知，普通文件可显式刷新。

dashboard 是插件定义的普通 JSON 文件，通过 document 工作副本接口编辑、保存、撤销和处理外部冲突，不增加 Eidos File 格式语义。

插件提供 View、用户触发的 Action 或文档 Formatter。View 严格只有 page 和 file。
文本、媒体、Eidos 文件与表格通过能力访问。主题是独立的数据包。

视图使用 mount 入口，扩展使用 activate 并注册动作与格式化器。
宿主提供版本化编辑和任务接口。

宿主在执行视图前验证所需数据能力，不能暴露永远返回 unsupported 的占位方法。
宿主允许实现较小能力集合；运行期间仍可能撤销权限或拒绝具体操作。

## 2. 身份与作用域

插件 ID、贡献项 ID 与 placement 引用保持稳定。安装是设备级；启用、设置与连接授权按
Space 隔离。私有二进制存储归设备上的插件；表格插件配置保存在文件内。

Lite 将 `.eidos-plugin` 包关联到桌面宿主。从操作系统打开包（包括应用启动时）必须
进入与插件设置相同的包验证和确认流程。清单 ID 已安装时进入更新流程；版本不同时
展示已安装版本与新包版本。取消或包无效时，已安装版本必须保持不变。打开包不能
隐式启用任何 Space 中的插件；更新保留各 Space 原有的启用状态。多个系统打开请求
按顺序处理。

安装确认可以提供默认不勾选的选项，将符合条件的 `file/open` View 设为目标 Space
中对应扩展名的默认打开方式。宿主从已验证的包读取可关联项，并在用户勾选且该 View
可在此 Space 使用后保存。取消、安装失败或未勾选时保留原来的文件关联。更新保留用户
的选择。文件关联只选择编辑器，不授予额外权限。所选 View 不可用时，普通打开操作会
使用内置打开方式。

Binding 仅描述资源与定位，不授予权限。FileRef 的 ID 是上下文内的显示身份，
不是持久文件 ID 或权限凭证。宿主可附加相对路径与名称；没有文件元数据的表格会话使用
`id: "current"` 指代当前绑定文件，插件不能将它持久化为可移植文件身份。

操作权限来自宿主维护的实例、owner、Space、包版本、贡献项权限和当前调用，
不能由来宾传入的 ID 决定。

## 3. 描述文件与源码

使用 plugin.json 或单文件 TS/JS 的静态 manifest 导出。读取描述信息不执行插件代码。
入口仍为本地 ./ 路径；未知字段、重复 ID、无效 placement 必须拒绝。
SDK 只提供类型，使用 import type。

清单可以包含 `description`：非空的单行纯文本摘要，最多 1024 个 UTF-16 码元，
不能含 ASCII 控制字符。解析器必须在打包清单中保留该字段。Lite 在插件列表和
详情中优先显示已安装清单的描述；缺失时使用该插件的市场描述。宿主必须将描述
渲染为文本，不能作为 HTML。两者均缺失时，Lite 省略摘要，不替换为通用文案。

```ts
interface ViewDeclaration {
  id: string
  title: string
  entry: string
  kind: "page" | "file"
  capabilities?: Array<
    "document" | "eidos/schema" | "eidos/table" | "eidos/config"
  >
  access?: "read" | "write"
  configuration?: ViewConfiguration
  icon?: PluginIconDefinition
}
```

Page 不能声明绑定文件的数据能力。File view 可组合 eidos/schema、eidos/table、eidos/config。
每项声明只提供 capabilities.eidos 中对应的成员，父命名空间不隐含授权。未知或重复能力必须拒绝。
document 用于文本文件，不能与 Eidos 能力组合。未声明数据能力时，通过 filesystem 访问普通文件和媒体；
不能根据扩展名自动授予未声明能力。

access 默认为 read，是贡献项级权限上限。Page 同时具有工作区授权时可以显式声明 write。
Action 声明继续使用 workspace/file/document/table context 和 access，它们是调用条件，
不是 View 分类。

Lite 可执行包声明 requires.pluginApi 为 3.0.0；Serve 使用相同 major，但仅实现较小表格能力集合。
版本不授予权限。API 1.x/2.x 可执行包必须源码迁移，不能假装使用新上下文。

### 主题插件

主题声明 kind: theme、theme.stylesheet，CSS 及嵌入字体需要校验；
不允许可执行贡献、设置或授权。主题全局选择，不按 Space 启用。
Lite 保留未变更的纯数据 API 1.6.0 主题契约；Serve 不支持宿主主题。

## 4. SDK 与生命周期

View 默认导出 mount(ctx, root)；extension 默认导出 activate(ctx)，在激活结束前注册
已声明的 action/formatter。注册先暂存，失败不发布部分结果。两种入口均可同步／异步
返回 Disposable。

ViewContext 有 binding、capabilities、signal、subscriptions 四个入口。
Binding 为 page 加 route，或 file 加 FileRef，以及可选的 Eidos table/view location。
所有操作从 capabilities 开始，binding 只描述资源身份与元数据。
声明的数据能力位于 capabilities.document 或 capabilities.eidos 的对应成员。

Lite 额外提供受限 fs、network、storage、settings 和 ui；声明的连接通过 capabilities.connections 使用。
Serve 提供 eidos.table、通知与生成文件导出操作。
跨宿主 SDK 中可能缺失的服务必须是可选类型，调用前检查。
TextFileViewContext 和 TableFileViewContext 是类型组合，不增加 View 类型，也不创建权限。

View 仅暴露 settings.get；Lite Action 还支持 settings.set/reset。
HostUI 提供 notify，
openFile/navigate 为宿主可选操作；openFile 的相对路径仍由宿主校验和授权。

在 Lite 中，不传 route 的 `ui.navigate(viewId)` 必须复用主区域已打开的同一贡献 page View，仅将页面带到前台，不改变绑定或销毁 iframe。有状态页面可通过已有订阅更新内容。显式传入 route 则请求新的页面绑定，保留重新挂载行为。打开不同贡献仍正常挂载其页面。

View 宿主可以提供 `capabilities.ui.exportFile({ name, mimeType, data })`，用于导出生成文件。
name 必须是不含路径的可移植文件名，mimeType 必须是不含参数的媒体类型，data 必须是
不超过 16 MiB 的 Uint8Array。此操作不授予文件系统或绑定数据写入权限，只读 View 也可使用。
Lite 由原生保存对话框让用户选择目标，写入成功后返回 `{ status: "saved" }`，取消时返回
`{ status: "cancelled" }`。Serve 在可信父页面发起浏览器下载，返回
`{ status: "download-started" }`，不代表文件已保存。宿主必须在打开对话框或发起下载前校验请求。
Lite 必须拒绝同一实例的重叠导出，并在用户选择目标后、写入前重新检查实例生命周期与插件授权及版本。
失败通过 Promise 拒绝返回。不支持的宿主省略此方法，插件必须检查其存在性并提供可操作的反馈。
插件 iframe 的直接下载权限保持关闭。目前移动端与 Action 调用不提供此可选操作。

ExtensionContext 通过 capabilities.actions/formatters 注册，不暴露不可用的 settings。
文档 Action 的 binding 是文件身份，编辑能力位于 capabilities.document。
表格 Provider 在 capabilities.eidos 中提供 table（身份与 readContext）和 config（只读）。
getItems 仅接收这些 Eidos 成员及 signal；run 额外获得 capabilities.target、task、connections。
Provider 的配置读取限定在绑定表格和本插件命名空间。

能力、句柄与观察属于会话／调用。释放时取消工作、释放订阅，迟到调用失败。
插件释放 React root 等资源并忽略取消后的结果。观察失败不能阻塞其他订阅；
文档初始快照与后续事件保留原有交付顺序。

## 5. 直接加载源码与离线安装包

编译器静态检查描述文件、类型并打包浏览器模块，不执行插件代码、构建配置或安装脚本。
外部依赖要求受支持锁文件与匹配的本地安装身份，这不等于认证发布者。

包仍为包含 format、manifest、modules 的 gzip UTF-8 JSON。
声明入口与模块覆盖必须一致；压缩和解压均限制 16 MiB。
共享打包器拒绝重复 JSON key、无效脚本和外部模块导入。
format 2 必须包含 requires，format 1 不能包含。哈希标识确切包字节。
旧宿主必须拒绝不兼容新包，不能自动替换成旧 API。

源码变化先检查再重挂载；失败保留／恢复上次可用代码。权限声明变化重新审查。
自动源码更新是临时状态，安装才持久化包版本；回退代码不撤销数据写入或外部副作用。

## 6. View 与路由

navigation 和 plugin/settings 对应 page。file/open 对应非 table 绑定的 file view；
table/view 对应声明 eidos/table 的 file view。声明 eidos/schema 或 eidos/config 的 file/open
视图只匹配 .eidos，document 能力不能
宣称处理二进制 .eidos。媒体通过普通 file view 流式访问，不再需要 media View。

Placement、命令面板、菜单、工具栏和快捷键引用已声明贡献项，不授予额外权限。
表格绑定携带内部定位，实际表格权限始终由宿主验证。Page route 是插件拥有的不透明字符串，
不是文件系统路径。迁移应保留已保存视图 ID、路由和默认文件关联。

## 7. 授权资源

Lite 支持 `sidebar/explorer` 贡献位置，引用 page View。贡献必须替换完整探索器区域，包括 Space 标题和探索器工具栏；宿主不得在活动替代探索器上方添加内置标题、搜索、排序或创建控件。窗口导航和应用控制属于此区域之外的宿主外壳。用户通过插件管理页按 Space 选择替代探索器，并可返回内置探索器。挂载前校验声明和启用状态；插件不可用或失败时必须恢复完整内置探索器，包括标题，并提供恢复入口。临时的宿主文本搜索覆盖层必须保留插件挂载和浏览状态。侧边栏 View 同样遵循沙箱、访问级别、版本校验和释放契约。仅此位置提供 `capabilities.explorer`：`read()` 返回 `{ rootDirectory, activePath, sort }`；`watch(listener)` 订阅变化并返回可释放订阅，不提供初始回调。路径相对 Space；root 为 null 表示 Space，activePath 为 null 表示未打开文件。此上下文不授予文件权限，文件打开通过 `ui.openFile` 使用宿主的编辑器选择。

Lite API 3.1 提供独立的 `ctx.capabilities.filemeta` 能力，通过 sqlite-fs-meta 原生 namespace API 实现 `read(path, namespace)` 和 `patch(path, namespace, { set?, remove? })`。`workspace.filemeta` 声明 1–16 个不重复 namespace 和可选 `write: true`。namespace 以 ASCII 字母或数字开始，后续允许字母、数字、`.`、`_`、`-`，最多 255 字节。读取默认仅限绑定文件，Space 范围读取要求 `workspace.files`；写入同时要求属性写权限和当前贡献项 `access: "write"`，不授予内容写权限。读取完整 JSON 对象，包括 files.eidos 未定义的字段，缺失 namespace 返回 `{}`。patch 保留其他键；null 是值，remove 删除键。set/remove 重叠、无效键、非 JSON 值及超过 1 MiB 的 patch 必须在写入前失败。键不能为空、不能含 NUL、最多 1024 字节；patch 最多 1024 个键、嵌套深度 32。文件系统原生限制可能更小。损坏的属性不能被静默覆盖。宿主校验 Space 路径，拒绝符号链接、目录、缺失文件；Unix 写入拒绝多重硬链接。属性操作立即作用于文件系统，不是 Eidos File 事务或跨进程并发保证。修改使 filesystem watch 失效。这些能力仅适用于 Lite，其他宿主在兼容性检查中拒绝相关声明。

Filesystem 能力提供 readText/writeText、readBinary/writeBinary、list/stat、delete/rename、
getUrl、watch。Lite 校验路径、范围、受保护文件和 I/O。文本上限 2 MiB，二进制上限 16 MiB；
宿主流 URL 不暴露原生句柄。

Lite API 3.1 的 `fs.list(folder, options?)` 支持 recursive（默认 true）、includeDirectories（默认 false）及已有扩展名筛选。`recursive: false, includeDirectories: true` 必须返回当前层级并包含空目录；扩展名筛选只作用于文件。FileStat 可提供 modifiedAtMs 用于排序。枚举任意目录仍需要 workspace 权限；绑定文件的伴随文件列表不授予目录遍历权限。

文件贡献项具有受限文件目录／伴随文件范围。更广的 Space 访问要求 workspace.files；
workspace Action 的 context 本身不提供权限。写入还要求当前贡献项 access: write，
包级工作区写授权不能使只读贡献项可写。权限取声明、授权、贡献项和生命周期的交集。

直接文本／二进制写入、删除、重命名不能绕过插件服务中已有工作副本：返回 BUSY，
调用方使用 document 编辑和保存。这不是跨进程通用事务保证；直接 filesystem 写入不是
乐观并发编辑接口。

私有 storage 提供 list/read/write/delete、声明配额、原子串行写入；单对象上限 4 MiB，
最多 25000 对象。匿名网络读取仍是限定域名的受限 HTTPS 请求，不暴露凭据。

## 8. 文本文档

Document 提供 read、observe、edit、save、undo、redo。
edit 参数为 text、expectedVersion，可选 label/group，修改工作副本并返回 applied/stale 与快照；
save 返回 saved/conflict 与快照。过期修改不能覆盖新内容，磁盘冲突保留草稿，
不得悄悄更新版本重试。编码、BOM、换行与显式保存语义保持不变。

宿主拥有共享撤销和可恢复草稿。不能因上下文路径变化就用直接文件写入替代。
Formatter 通过 capabilities.formatters 注册，接收 text/path/signal 并返回 text；
宿主检查版本／上下文后应用可撤销编辑，不给 formatter 文档写句柄。

Android 和 iOS 上的 document 文件 View 绑定一个不超过 2 MiB 的普通 UTF-8 文件。
修改需在 View 声明 `access: "write"`。宿主在当前编辑器内保留工作副本和编辑历史，
提供保存按钮，并在有未保存修改时确认是否关闭。原生写入先比较磁盘版本，再替换绑定文件。
此权限不授予对 Space 中其他文件的写入权限。

## 9. 结构化数据与输出

Eidos 操作按职责组织在 ctx.capabilities.eidos 下：

- schema 由 eidos/schema 声明，提供 listTables()、readTable(tableId)，读取整个绑定文件的表结构。
  表格视图也可使用，不授予记录读取权限。
- table 由 eidos/table 声明，提供 readContext/readRows/aggregate/setViewConfig/openRecord/watch，
  操作当前表格和已保存视图。必须具有表格绑定，调用方不能通过 ID 重新绑定。
  setViewConfig 完整替换 view.properties.plugin，调用方应先合并需要保留的字段。
- config 由 eidos/config 声明，提供 read(tableId)、write(tableId, { value, expectedVersion })、
  watch(tableId, listener)。仅访问本插件的配置命名空间。文件绑定可选择文件内的表格；
  表格绑定仅能访问当前表格，即使同时声明 eidos/schema 也不能扩大配置范围。

配置写入要求贡献项 write、expectedVersion 及宿主修改权限，并保留其他命名空间和未知设置。
配置观察返回可释放的失效通知订阅，不发送初始快照，可能包含无关变更；订阅者先读取，再在通知后重新读取。
宿主在配置写入成功及绑定文件变更时发送通知，释放后停止交付。声明顺序不能改变语义。

查询范围、字段 ID、派生值和校验由 Eidos File Runtime 定义，不暴露 SQLite。
Lite 支持三个成员；Serve 仅支持 eidos/table，声明其不支持的能力应在挂载前被兼容检查拒绝。

## 10. 设置与宿主交互

Settings 按 Space/plugin 存储，读取修改写回保留未知值。私有缓存与加密凭据留在设备；
表格插件配置随文件移动。界面使用注入的语义主题变量，框架依赖由插件自行打包。

动态表格 Action 使用 activate/registerTableProvider、getItems、run。
宿主冻结目标集合并签发 readToken。插件分页遍历、重新检查字段、响应取消，仅更新已授权
输出范围。task.declareOutputs 校验输出样本并确定可写字段范围，返回 Promise<void>，样本无效时拒绝；输出样本的规范 JSON 表示以 UTF-8 编码计算，最多 4 MiB。
每次运行在写入前声明一次。样本使用有效的 readToken、具有相同的输出字段集合，
对样本记录的后续写入必须与声明的样本值一致。
task.report 提供进度。逐行写入为增量提交；取消不回滚已完成记录。
undo/redo 使用宿主保存并检查冲突的值，不重放外部请求。

ctx.capabilities.connections 独立于 Eidos 数据能力。Lite 视图和普通动作提供 isConfigured/request，
表格动作运行提供 request。调用要求已声明连接和有效上下文。普通动作请求绑定调用 ID，
结束时取消；后续调用不能使旧句柄恢复有效。Connections 由宿主管理凭据、数据／并发限制与生命周期。可配置模型服务连接使用用户在宿主中设置的端点、模型和凭据。秘密不进入插件代码、文件设置、安装包或诊断。
超时不能证明外部操作没有发生。

## 11. 隔离与诊断

插件在隔离容器运行，不能由宿主 import/eval/Node VM 直接执行。
iframe 使用 allow-scripts，不提供同源宿主权限。CSP 拒绝未声明网络、脚本和原生 API；
worker／域名能力需要声明与校验，WASM 不额外获得权限。

每次请求检查 owner、Space、版本、贡献项和调用。保留激活／挂载期限、取消、
每通道最多 64 个待处理 RPC 和载荷限制。这些是协作式期限，不承诺抢占同步死循环
或独立隔离共享 renderer 崩溃。宿主必须明确实际提供的隔离保证。

稳定错误包括 INVALID_REQUEST、UNSUPPORTED_API、PERMISSION_DENIED、INSTANCE_CLOSED、
STALE_REVISION、ALREADY_EXISTS、BUSY、TOO_LARGE、IO_ERROR、TIMEOUT、CANCELLED、
REGISTRATION_CONFLICT、DEPENDENCY_MISSING、SOURCE_INVALID。文本冲突仍为类型化结果。
诊断文本是不可信输入，默认不记录文档内容或凭据。

## 12. Agent 创作工具与版本接受

plugin-tools 负责 create/templates/check/pack。CLI plugin 管理／检查包，旧创作命令不是别名。
检查使用实际宿主 profile；编译通过不等于运行验证。Agent 保留源码、ID、数据、设置和锁文件，
报告准确的已验证宿主。

迁移改变声明和上下文路径，不改变文件格式或已存插件命名空间。
activate、task.declareOutputs、配置 key、数据 schema 无需一起修改。
插件自身确需修改 schema 时，单独提供迁移与降级测试。插件作者负责自己的数据迁移；
任务写入按增量完成。

## 13. 参考场景与验收

必须验证声明支持的 profile，包括：

- page/file 两种 View 的导航与 file/open。
- 文本保存重开、undo/redo、过期编辑及磁盘冲突。
- 通用文件／媒体不会获得未声明的 document/eidos 能力。
- 表格查询／配置范围、目标分页、取消和部分撤销。
- 缺少数据能力在执行前拒绝，没有顶层别名或携带操作的 binding。
- Eidos 能力组合与声明顺序无关，伪造请求不能访问未声明能力。
- 结构读取权限不能扩大表格查询和配置范围。
- 配置观察接收写入及外部失效通知，释放后停止。
- 连接独立于 Eidos 数据能力，并随调用结束失效。
- 包级写授权不能使只读贡献项可写。
- 直接写入不能绕过已有插件工作副本。
- 关闭重挂载无遗留句柄或重复注册。
- 相同表格视图代码可在 Lite/Serve 使用，并判断宿主可选能力。
- 本地翻译只在设备上运行，插件调用不会下载，缺失或关闭时报告状态且不回退。
- 旧版本要求／声明失败时保留已有可用安装。

## 插件兼容契约

Lite 声明可执行 API 3.25.0，CLI Serve 声明 API 3.7.0。TypeScript 与 Rust 共用
packages/plugin-runtime/src/compatibility-data.json 的能力清单。
View kind 产生 view.page/view.file，绑定数据能力产生 data.document、data.eidos/schema、data.eidos/table、data.eidos/config；普通文件视图需要 data.file 支持。
主题保留独立未变更契约。旧 format 1 的诊断可能返回未声明版本，不能将其视为 API 3 一致性承诺。

SDK 包版本、插件版本和产品版本相互独立。check --target 必须拒绝不支持的能力；
doctor 要检查 compatible:false。源码实现与已发布可用性分别报告，本地构建通过不代表已经发布。
