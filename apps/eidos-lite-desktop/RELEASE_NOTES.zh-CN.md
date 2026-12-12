## 新功能

这次更新让整理一批数据更顺手。你可以从其他表格粘贴数据，批量修改记录，再按不同视图的用途分别排列。我们也重新设计了字段和视图设置，改进了单元格、展开记录和公式的编辑体验，并优化了菜单、主题、搜索和版本历史。

### 跨表粘贴，预览新增列

从其他表格复制一块数据，选中 Grid 中的起始单元格后粘贴。行数不够时会自动补齐。如果还需要新增列，预览会把它们和已有列并排显示，用绿色标出新增列。核对列名、类型和样例值后，再确认粘贴。

[![Team 右侧用绿色标出了两列新增字段。](https://media.eidos.space/releases/lite/0.43.0/paste-preview/14def357d68f8280e94fe6bac5b94932f2223f0af3d8e262572c697168a6a564/screenshot.webp)](https://media.eidos.space/releases/lite/0.43.0/paste-preview/14def357d68f8280e94fe6bac5b94932f2223f0af3d8e262572c697168a6a564/screenshot.webp)

### 批量编辑记录

在 Grid 中勾选多行，从视图标签上方的工具栏选择字段，就能一次更新所有选中记录。例如，把几项任务一起标记为已完成，或给它们设置相同的截止日期。

也可以拖出矩形选区，在选区内右键，批量编辑它覆盖的记录。

[![选中 Grid 中的三行，将状态一起改为已完成。](https://media.eidos.space/releases/lite/0.43.0/bulk-edit/ee51caf75fa84d8f2f42116d62530dcafcd1f8d8b7becd650f99a9a7bff84f4b/poster.webp)](https://media.eidos.space/releases/lite/0.43.0/bulk-edit/ee51caf75fa84d8f2f42116d62530dcafcd1f8d8b7becd650f99a9a7bff84f4b/demo.mp4)\
[观看演示](https://media.eidos.space/releases/lite/0.43.0/bulk-edit/ee51caf75fa84d8f2f42116d62530dcafcd1f8d8b7becd650f99a9a7bff84f4b/demo.mp4)

### 为每个视图单独排列记录

同一张表可以在不同视图中保留不同的记录顺序。清除当前视图的排序规则后，就能手动排列记录。重新打开文件时，排列仍会保留。

- **Grid** 中可以一起拖动多条不相邻的行，也可以在指定行的上方或下方插入记录。
- **Gallery** 中可以框选多张卡片一起拖动。其他卡片保持原位，插入线标出落点，松手后仍保留选区。
- **Kanban** 中可以把多张卡片移到另一组的指定位置，一次撤销就能恢复原来的分组和位置。移动或删除卡片后，看板会保持当前滚动位置。

> **兼容性提示**　首次保存手动排列后，只有支持此功能的客户端才能打开该文件。如果在多台设备上使用同一文件，请先确认各端均已支持。

[![框选两张 Gallery 卡片，拖到第一行插入线的位置。](https://media.eidos.space/releases/lite/0.43.0/gallery-order/f13f3377512581fd9e035f6fdd472f70c74b088955575c8999dbdf51226149de/poster.webp)](https://media.eidos.space/releases/lite/0.43.0/gallery-order/f13f3377512581fd9e035f6fdd472f70c74b088955575c8999dbdf51226149de/demo.mp4)\
[观看演示](https://media.eidos.space/releases/lite/0.43.0/gallery-order/f13f3377512581fd9e035f6fdd472f70c74b088955575c8999dbdf51226149de/demo.mp4)

## 改进

- 拖动多条排序规则即可调整优先级。
- 单选和多选字段支持拖动选项排序、直接改名和单独改色。
- 局域网配对邀请现在会包含自定义 IPv4 网段上的可用地址。手机需能访问电脑，并使用支持该网段的移动端版本。

## 问题修复

- 单选字段的默认选项已被删除时，文件仍可正常打开，新记录中的该字段会留空。
- 开启文本换行后，Grid 中的长中文和不含空格的长单词会按列宽换行，所选行高保持不变。
- 上次访问的表被删除后，重新打开文件或通过历史记录返回时，会打开文件中仍然存在的表。
