# LinkMind 前端功能 PRD

## 一、产品概述

LinkMind 知识图谱前端是一个基于 React + X6 的可视化知识管理系统，提供知识节点管理、关系管理、分层浏览、笔记管理等核心功能。

## 二、功能架构

### 功能模块

```
┌─────────────────────────────────────────────────────────────┐
│                    顶部工具栏 (Toolbar)                      │
│  搜索框 | 展示模式切换 | 新增节点 | 重置画布 | 导入/导出    │
├─────────────────────────────────────────────────────────────┤
│                  面包屑导航 (Breadcrumbs)                    │
│  根节点 > 层级1 > 层级2 > 当前节点                          │
├─────────────────────────────────────────────────────────────┤
│                    知识画布 (GraphCanvas)                    │
│  X6图编辑引擎 | 节点展示 | 关系连线 | 展开/折叠 | 双击下钻   │
├─────────────────────────────────────────────────────────────┤
│              三种展示模式 (Display Modes)                    │
│  inner(内嵌) | popover(悬浮) | drawer(抽屉)                 │
└─────────────────────────────────────────────────────────────┘
```

### 功能列表

| 功能模块 | 功能点 | 优先级 | 状态 |
|----------|--------|--------|------|
| 节点管理 | 新增节点 | P0 | ✅ |
| 节点管理 | 编辑节点 | P0 | ✅ |
| 节点管理 | 删除节点 | P0 | ✅ |
| 节点管理 | 循环依赖检测 | P1 | ✅ |
| 关系管理 | 添加依赖 | P0 | ✅ |
| 关系管理 | 删除依赖 | P0 | ✅ |
| 知识画布 | X6图渲染 | P0 | ✅ |
| 知识画布 | 节点展开/折叠 | P0 | ✅ |
| 知识画布 | 双击下钻 | P0 | ✅ |
| 知识画布 | 搜索筛选 | P1 | ✅ |
| 笔记管理 | 新增笔记 | P0 | ✅ |
| 笔记管理 | 编辑笔记 | P0 | ✅ |
| 笔记管理 | 删除笔记 | P0 | ✅ |
| 笔记管理 | 批量删除 | P1 | ✅ |
| 笔记管理 | 标签/备注 | P1 | ✅ |
| 展示模式 | 内嵌模式 | P0 | ✅ |
| 展示模式 | 悬浮弹窗 | P0 | ✅ |
| 展示模式 | 右侧抽屉 | P0 | ✅ |
| 面包屑 | 导航回退 | P0 | ✅ |
| 数据导入导出 | 导出数据 | P1 | ✅ |
| 数据导入导出 | 导入数据 | P1 | ✅ |

## 三、交互设计

### 3.1 节点交互

| 交互 | 触发方式 | 行为 |
|------|----------|------|
| 选中 | 单击节点 | 高亮节点 |
| 展开/折叠 | 单击节点（inner模式） | 切换展开状态，显示/隐藏附属列表 |
| 下钻 | 双击节点 | 进入子层级，更新面包屑 |
| 编辑 | 点击编辑按钮 | 弹出编辑弹窗 |
| 删除 | 点击删除按钮 | 弹出确认弹窗 |
| 悬浮展示 | 单击节点（popover模式） | 显示悬浮弹窗 |
| 抽屉展示 | 单击节点（drawer模式） | 打开右侧抽屉 |

#### 3.1.1 展开/收起状态可视化

节点右侧的圆形开关把「展开」与「收起」做成两套明显不同的视觉语言，避免用户分不清当前层级是否还有隐藏内容（实现见 `frontend/src/features/mindmap/MindCanvas.tsx` 与 `frontend/src/styles.css` 的「节点展开/收起开关」小节）：

| 状态 | 开关外观 | 节点本体 | 悬停提示 |
|------|----------|----------|----------|
| 展开 | 白底、灰边圆形按钮，内部「−」 | 常规样式 | 「收起 N 个后代节点」 |
| 收起 | 实心彩色圆形按钮（跟随节点配色），内部白色「+」 | 外圈叠加橙色虚线框 | 「展开（隐藏 N 个后代节点）」 |

- **数量徽标**：收起时按钮右上角挂橙色圆形徽标，显示被隐藏的后代节点总数（超过 99 显示 `99+`），一眼看出收起后藏了多少内容。
- **点击热区**：开关圆形按钮外扩到半径 14px 的透明热区，小节点也容易点中；`stopPropagation` 保证不会误触发节点的选中/折叠。
- **工具栏**：画布顶部「全部展开」按钮可一键展开所有节点。
- **与选中态共存**：选中节点使用蓝色虚线流动环，收起节点使用橙色静态虚线环，两种状态可同时可见且互不干扰。

#### 3.1.2 节点文档数量标识

节点底边中点挂一枚数量徽标，直观展示该节点挂载的文档数量（实现见 [MindCanvas.tsx](file:///coding/linkmind/frontend/src/features/mindmap/MindCanvas.tsx) 与 `styles.css` 的「节点文档数量徽标」小节）：

| 项 | 说明 |
|------|------|
| 显示条件 | 仅当节点文档数 `props.length > 0` 时显示；根节点统计 `map.props` |
| 外观 | 白底胶囊 + 分支色描边/文字，显示「N 篇」，宽度随位数自适应（3 位数也不会溢出） |
| 位置 | 节点底边中点，压在边框上，不遮挡标题文字与连线 |
| 悬停 | SVG `<title>` 提示「文档 N 篇」 |
| 计数口径 | fs 模式每个文档即一篇 md；db 模式为节点 props（文档）数 |

### 3.2 列表交互

> **文档（原「属性」）交互（2026-12-02 调整）**：产品术语统一为「文档」，抽屉标题为「文档列表」，按钮为「＋ 新建文档」。
>
> | 交互 | 触发方式 | 行为 |
> |------|----------|------|
> | 新建文档 | 抽屉「＋ 新建文档」 | 弹窗只填「文档名称」；fs 模式提示将创建 `名称.md`；点「创建并编辑」后创建文档（fs 写入空 md）并自动跳转笔记页 **编辑模式** |
> | 重命名文档 | 文档卡片「编辑」 | 弹窗仅回填名称，保存只改名；正文在笔记页维护 |
> | 删除文档 | 文档卡片「删除」 | 确认弹窗；fs 模式同时删除磁盘 md 文件 |
> | 正文编辑 | 卡片「打开文档 →」或新建后自动跳转 | 进入 `/note?...&mode=edit`，正文不再在弹窗内填写 |

| 交互 | 触发方式 | 行为 |
|------|----------|------|
| 新增笔记 | 点击添加按钮 | 弹出表单弹窗 |
| 编辑笔记 | 点击编辑按钮 | 弹出编辑弹窗，回显内容 |
| 删除笔记 | 点击删除按钮 | 弹出确认弹窗 |
| 批量删除 | 勾选多选框后点击批量删除 | 弹出确认弹窗 |
| 空状态 | 无数据时 | 显示空状态文案和引导按钮 |

#### 3.2.1 删除知识地图与回收站

| 交互 | 行为 |
|------|------|
| 删除入口 | 首页卡片操作区「删除」→ 确认弹窗；弹窗按数据源模式展示不同的处理顺序与警告 |
| 磁盘真源删除 | 警告文案说明：先把磁盘数据同步到数据库并标记为无效，再删除磁盘目录与文件；提示磁盘文件会一并移除，请先备份 |
| DB真源删除 | 警告文案说明：先删除绑定的磁盘目录与文件（如有），再把数据库数据标记为无效 |
| 软删除 | 删除后地图从首页列表消失并进入回收站；`maps`/`nodes`/`props` 仅标记 `deleted_at`，不物理删除；同名地图可立即重新创建 |
| 回收站入口 | 首页顶栏「回收站」按钮 → 弹窗列表展示已删除地图：名称、数据源模式、节点数、文档数、删除时间 |
| 打开脑图 | 回收站每行「打开脑图」→ 先以 `allow_deleted=1` 加载数据，成功后**自动关闭回收站弹窗**并进入该脑图（只读预览态）；数据存放在独立的 `trashPreview`，不写入首页正常地图列表，返回首页后该地图不会出现在未删除列表中 |
| 取消删除 | 回收站每行「取消删除」→ 二次确认后恢复软删除标记；原本绑定磁盘目录的地图会把 DB 数据重新写回磁盘并切回磁盘真源；标题冲突自动加后缀 |
| 永久删除 | 回收站每行「永久删除」→ 二次确认后物理清理数据库中的无效数据，不可恢复 |
| 空状态 | 回收站为空时显示「回收站为空」 |

### 3.3 搜索交互

| 交互 | 触发方式 | 行为 |
|------|----------|------|
| 实时搜索 | 输入关键词 | 实时过滤节点，高亮匹配项 |
| 清空搜索 | 删除关键词 | 恢复显示所有节点 |

### 3.4 面包屑交互

| 交互 | 触发方式 | 行为 |
|------|----------|------|
| 层级回退 | 点击面包屑项 | 回退到对应层级 |
| 当前层级 | 最后一项 | 显示为粗体，不可点击 |

### 3.5 导入知识地图弹窗

「磁盘真源」页签的目录浏览交互（另一页签「DB真源模式」用于 TXT 大纲导入）：

| 元素 | 行为 |
|------|------|
| 根目录栏 | 显示当前浏览根目录的服务器绝对路径，默认 `KNOWLEDGE_ROOT` |
| 切换根目录 | 展开输入框，填写服务器绝对路径（以 `/` 开头）后确定；校验失败留在输入态并提示 |
| 默认根目录 | 仅在自定义根目录时出现，一键回到 `KNOWLEDGE_ROOT` |
| 提示文案 | 根目录栏下方提示「默认浏览 KNOWLEDGE_ROOT；也可切换其他服务器绝对路径（容器内需已挂载）」 |
| 目录行 | 左侧文件夹图标 + 名称 + 文档数；点行进入下一级 |
| 文件夹图标 | 已进入过的目录显示**打开态**文件夹（含纸张），未进入显示**关闭态**；切换根目录后重置 |
| 导入按钮 | 默认根目录的根级不可导入；自定义根目录允许直接导入该根目录（传绝对路径）；按钮文案为「导入「目录名」」 |
| 根节点映射 | 导入目录的名称即脑图根节点（`maps.title` = 目录名）；目录直属 md 作为根节点文档，子目录作为根节点的一级子节点，不再重复生成同名节点 |
| 页签按钮 | 「磁盘真源」/「DB真源模式」胶囊式页签，左右留白 16px，不再贴边 |

#### 3.5.1 数据源模式切换

| 项 | 说明 |
|----|------|
| 入口 | ① 脑图页顶栏 `#bar` 的地图工具区；② 首页「编辑知识地图」弹窗（仅编辑已有地图时显示）。两处按钮文案一致：当前为 DB真源显示「切换为磁盘真源」，当前为磁盘真源显示「切换为 DB真源」 |
| 二次确认 | 点击后弹确认框说明覆盖范围，确认后才调用接口；成功后刷新当前地图缓存并清空选中/折叠态（节点 id 形态会变化） |
| DB真源 → 磁盘真源 | 调用 C-16：先备份 DB 树，再把数据库结构写成磁盘目录与 md 文档。已绑定 `fs_path` 的地图写回原目录；未绑定的（如 TXT 大纲导入）在 `KNOWLEDGE_ROOT`（容器内即宿主 `KNOWLEDGE_HOST_PATH`）下按地图名新建目录，重名自动追加 `-2`、`-3` |
| 磁盘真源 → DB真源 | 调用 C-17：扫描绑定目录，用磁盘目录结构与文档覆盖数据库中的节点和文档，随后切换为 DB真源 |
| 根节点映射 | 两种方向都保持「目录名即脑图根节点」：根目录直属 md 对应地图根级文档，子目录对应一级节点 |

### 3.6 笔记文档预览与编辑

| 能力 | 行为 |
|------|------|
| Markdown 预览 | 与编辑器共用 Vditor/Lute 渲染管线，支持 GFM 表格、标题、列表、引用、代码块与行内样式 |
| Mermaid | ` ```mermaid ` 代码块在预览和 IR 编辑模式下均渲染为 SVG 图；脚本从本地 `/vditor` 加载，不访问外网 |
| Mermaid 大图 | 预览模式点击图打开大图弹窗，支持 50%～300% 缩放、恢复 100%、Esc 或关闭按钮退出；按住左键抓取平移，滚轮以鼠标位置为中心缩放，放大后画布可滚动 |
| 代码复制 | 每个普通代码块右上角提供「复制」按钮；优先使用 Clipboard API，HTTP 环境回退到兼容复制，并反馈已复制/复制失败 |
| 文档大纲 | 预览模式在右侧展示从渲染结果提取的 h1～h6 大纲，滚动时同步高亮、点击跳转；**编辑模式默认展开 Vditor 内置大纲面板**（工具栏「大纲」按钮为打开态，可再次点击收起），面板顶部提供「全部展开 / 收起到一级」按钮，**默认收起到一级**；编辑区滚动时按章节位置高亮对应大纲条目（折叠时高亮最近的可见上级），并自动滚动大纲保持高亮项可见；Vditor 重绘大纲后自动恢复展开状态与高亮 |
| 页面滚动 | `.lm-page` 占满路由剩余高度并启用纵向滚动；顶栏（`z-index: 30`）和大纲保持 sticky，滚动时正文不会盖住顶栏，按钮始终可点击 |
| 正文宽度 | 预览模式默认**铺满**顶栏以下可用区域（保留 LinkMind 顶栏、笔记页导航与右侧大纲），编辑模式默认 1600px、最大 2400px；两模式各自记忆宽度（`lm.note.preview.width` / `lm.note.width.v3`）；三种调节方式等价：① 顶栏「− 数值 ＋」控件微调（步长 80px，范围 560～2400px，预览铺满时点「−」先切到当前可见宽度、点「＋」到可见宽度即回到铺满）；② 拖动正文右侧竖向手柄（560～2400px）；③ 双击手柄时预览恢复铺满、编辑恢复 1600px |
| 笔记导航 | 顶栏提供「返回脑图」，使用当前文档的 `mapId` 回到所属 `/map/:mapId`；同时保留「返回首页」 |
| 弹窗防误关 | 通用编辑弹窗、目录导入、仓库登记和 Mermaid 大图均不响应遮罩空白点击，只通过显式关闭/取消按钮（大图也支持 Esc）退出 |
| 快捷键 | 编辑模式默认对齐 Typora（Windows/Linux 用 Ctrl，macOS 用 ⌘），见下表；顶栏「快捷键」按钮可随时查看 |
| 渲染时序 | 预览串行执行并跳过过期任务，避免 StrictMode 下空内容覆盖接口返回的正文 |

#### 3.6.1 编辑模式快捷键（对齐 Typora）

实现见 [VditorEditor.tsx](file:///coding/linkmind/frontend/src/features/notes/VditorEditor.tsx)：Vditor 工具栏项的默认快捷键被显式清空后，通过 `keydown` 统一映射为 Typora 默认组合键；标题与表格等复用 Vditor 工具栏按钮的点击事件，保证排版逻辑一致。

| 快捷键 | 功能 | 说明 |
|--------|------|------|
| Ctrl/⌘ + B | 加粗 | 沿用 Vditor 内置 |
| Ctrl/⌘ + I | 斜体 | 沿用 Vditor 内置 |
| Ctrl/⌘ + U | 下划线 | 对选中文本包裹 `<u>` |
| Ctrl/⌘ + K | 超链接 | 沿用 Vditor 内置 |
| Ctrl/⌘ + 1~6 | 标题 1~6 | 触发标题菜单对应项 |
| Ctrl/⌘ + 0 | 正文段落 | 当前为标题时取消标题 |
| Ctrl/⌘ + Shift + K | 代码块 | 复用工具栏 `code` |
| Ctrl/⌘ + Shift + ` | 行内代码 | 复用工具栏 `inline-code` |
| Ctrl/⌘ + Shift + Q | 引用 | 复用工具栏 `quote` |
| Ctrl/⌘ + Shift + [ | 有序列表 | 复用工具栏 `ordered-list` |
| Ctrl/⌘ + Shift + ] | 无序列表 | 复用工具栏 `list` |
| Ctrl/⌘ + T | 表格 | 打开插入表格面板 |
| Ctrl/⌘ + S | 保存 | 调用笔记保存接口：**不切换预览、保持编辑模式**；保存期间编辑器只读（禁用输入与工具栏），保存完成后仅提示「保存成功」/「保存失败」 |
| Ctrl/⌘ + Shift + Z | 重做 | macOS 习惯，兼容 Vditor 默认 Ctrl+Y |

## 四、UI设计规范

### 4.1 节点样式

| 属性 | 值 |
|------|------|
| 宽度 | 240px |
| 默认高度 | 60px |
| 背景色 | #ffffff |
| 边框颜色 | #333333 |
| 展开边框 | 2px solid #10b981 |
| 搜索高亮边框 | 2px solid #1890ff |
| 边框圆角 | 8px |
| 阴影 | 0 2px 8px rgba(0,0,0,0.15) |

### 4.2 按钮样式

| 按钮类型 | 颜色 | 用途 |
|----------|------|------|
| 主按钮 | #10b981 | 新增节点 |
| 危险按钮 | #ef4444 | 删除、重置 |
| 次要按钮 | #444444 | 导入、导出 |

### 4.3 颜色规范

| 颜色 | 用途 |
|------|------|
| #1f1f1f | 工具栏背景 |
| #2a2a2a | 面包屑背景 |
| #333333 | 输入框背景 |
| #ffffff | 节点背景 |
| #10b981 | 成功/展开状态 |
| #ef4444 | 危险/删除操作 |
| #1890ff | 搜索高亮 |
| #faad14 | 警告提示 |

## 五、组件设计

### 5.1 GraphCanvas 组件

**职责**：知识画布主组件，基于 X6 图编辑引擎

**Props**：

| 属性 | 类型 | 必填 | 说明 |
|------|------|------|------|
| onEditNode | (node: NodeItem) => void | 是 | 编辑节点回调 |

**内部状态**：

| 状态 | 类型 | 说明 |
|------|------|------|
| graphRef | RefObject<Graph> | X6图实例引用 |
| isReady | boolean | 画布是否初始化完成 |
| popoverVisible | boolean | 悬浮弹窗是否显示 |
| popoverVisibleNodeId | string \| null | 当前悬浮节点ID |
| popoverPosition | { x: number; y: number } | 悬浮弹窗位置 |

**核心方法**：

| 方法 | 说明 |
|------|------|
| initGraph | 初始化X6图实例 |
| renderAllGraph | 全量渲染图（仅初始使用） |
| updateGraphIncrementally | 增量更新图 |
| handleNodeClick | 处理节点单击 |
| handleNodeDoubleClick | 处理节点双击 |
| handleEditNode | 编辑节点 |
| handleDeleteNode | 删除节点 |

### 5.2 Toolbar 组件

**职责**：顶部工具栏

**内部状态**：

| 状态 | 类型 | 说明 |
|------|------|------|
| showAddModal | boolean | 新增节点弹窗 |
| isExporting | boolean | 导出加载状态 |
| isImporting | boolean | 导入加载状态 |

**核心方法**：

| 方法 | 说明 |
|------|------|
| handleClearLevel | 重置画布 |
| handleExport | 导出数据 |
| handleImport | 导入数据 |

### 5.3 Breadcrumbs 组件

**职责**：面包屑导航

**核心逻辑**：

- 根据 store 中的 breadcrumbs 数组渲染
- 点击面包屑项触发 backToBreadLevel
- 最后一项为当前层级，不可点击

### 5.4 NodeModal 组件

**职责**：节点新增/编辑弹窗

**Props**：

| 属性 | 类型 | 必填 | 说明 |
|------|------|------|------|
| visible | boolean | 是 | 弹窗可见性 |
| onCancel | () => void | 是 | 取消回调 |
| editingNode | NodeItem \| null | 否 | 编辑的节点 |

**表单字段**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| name | string | 是 | 节点名称 |
| dependencies | string[] | 否 | 依赖节点 |
| displayMode | DisplayMode | 否 | 展示模式 |

### 5.5 NoteList 组件

**职责**：通用笔记列表（三种模式共用）

**Props**：

| 属性 | 类型 | 必填 | 说明 |
|------|------|------|------|
| items | ListItem[] | 是 | 笔记列表 |
| parentNodeId | string | 是 | 父节点ID |
| onAdd | (parentId, item) => void | 是 | 新增笔记回调 |
| onEdit | (parentId, itemId, patch) => void | 是 | 编辑笔记回调 |
| onDelete | (parentId, itemIds) => void | 是 | 删除笔记回调 |

**内部状态**：

| 状态 | 类型 | 说明 |
|------|------|------|
| showAddModal | boolean | 新增弹窗 |
| editingItem | ListItem \| null | 编辑项 |
| selectedIds | string[] | 选中项ID |
| selectAll | boolean | 是否全选 |

**核心方法**：

| 方法 | 说明 |
|------|------|
| handleAdd | 新增笔记 |
| handleEdit | 编辑笔记 |
| handleDelete | 删除单条 |
| handleBatchDelete | 批量删除 |

### 5.6 ListItemModal 组件

**职责**：笔记新增/编辑弹窗

**Props**：

| 属性 | 类型 | 必填 | 说明 |
|------|------|------|------|
| visible | boolean | 是 | 弹窗可见性 |
| onCancel | () => void | 是 | 取消回调 |
| onSubmit | (item) => void | 是 | 提交回调 |
| editingItem | ListItem \| null | 否 | 编辑的笔记 |

**表单字段**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| content | string | 是 | 笔记内容 |
| tags | string | 否 | 标签（逗号分隔） |
| remark | string | 否 | 备注 |

### 5.7 NodePopover 组件

**职责**：悬浮弹窗展示模式

**Props**：

| 属性 | 类型 | 必填 | 说明 |
|------|------|------|------|
| nodeId | string | 是 | 目标节点ID |
| x | number | 是 | 弹窗X位置 |
| y | number | 是 | 弹窗Y位置 |
| onClose | () => void | 是 | 关闭回调 |

**核心逻辑**：

- 使用 Ant Design Popover 组件
- 内容区域嵌入 NoteList
- 列表操作不关闭弹窗，实时刷新

### 5.8 NodeDrawer 组件

**职责**：右侧抽屉展示模式

**核心逻辑**：

- 使用 Ant Design Drawer 组件
- 内容区域嵌入 NoteList
- 抽屉保持打开，列表数据实时刷新

## 六、状态管理

### 6.1 Store 结构

| 状态 | 类型 | 说明 |
|------|------|------|
| currentNodes | NodeItem[] | 当前层级节点列表 |
| currentLevelId | string | 当前层级ID |
| breadcrumbs | BreadItem[] | 面包屑导航 |
| globalDisplayMode | DisplayMode | 全局展示模式 |
| canvasView | CanvasViewState | 画布视图状态 |
| searchKeyword | string | 搜索关键词 |
| popoverVisibleNodeId | string \| null | 悬浮弹窗节点 |
| drawerVisible | boolean | 抽屉是否打开 |
| drawerTargetNodeId | string \| null | 抽屉目标节点 |
| isLoading | boolean | 加载状态 |
| levelHistory | LevelHistory[] | 层级历史 |

### 6.2 Actions

| Action | 参数 | 说明 |
|--------|------|------|
| addNode | node: NodeItem | 新增节点 |
| updateNode | nodeId, patch | 更新节点 |
| deleteNode | nodeId, isCascade | 删除节点 |
| toggleNodeExpand | nodeId | 切换展开状态 |
| addListItem | parentNodeId, item | 新增笔记 |
| updateListItem | parentNodeId, itemId, patch | 更新笔记 |
| deleteListItem | parentNodeId, itemIdList | 删除笔记 |
| drillDown | targetNodeId | 下钻到子层级 |
| backToBreadLevel | targetIndex | 回退到指定层级 |
| resetToRoot | - | 重置到根节点 |
| setGlobalDisplayMode | mode | 设置展示模式 |
| exportData | - | 导出数据 |
| importData | data | 导入数据 |

### 6.3 数据持久化

- 知识地图、节点、属性、笔记统一通过后端 API（`/api/v1`）持久化到 **PostgreSQL 主库**（5 张业务表：`git_repos` / `git_actions` / `maps` / `nodes` / `props`）
- 状态变更成功后以服务端返回的整树刷新本地缓存；页面刷新、关闭浏览器后重新打开均不丢数据
- `localStorage` 不再承载业务数据，仅保留瞬时 UI 状态（选中、折叠、弹窗等）
- 导入/导出由后端聚合处理：导入 `POST /api/v1/maps/import`（服务端扫描目录并落库），导出 `GET /api/v1/maps/export`

## 七、性能优化

### 7.1 增量更新

- 节点数据变化时使用 `node.setData()` 局部更新
- 避免 `graph.clearCells()` 全量重绘
- React 组件通过 `effect: ['data']` 响应式更新

### 7.2 事件冲突处理

- inner 模式由 React 组件处理点击事件
- popover/drawer 模式由 X6 事件处理
- 使用 `e.stopPropagation()` 阻止事件冒泡

### 7.3 防抖处理

- 搜索输入使用防抖
- 布局更新使用防抖

## 八、数据模型

### 8.1 NodeItem

```typescript
interface NodeItem {
  id: string;
  name: string;
  dependencies: string[];
  children: ListItem[];
  isExpanded: boolean;
  displayMode: DisplayMode;
  createTime: string;
}
```

### 8.2 ListItem

```typescript
interface ListItem {
  id: string;
  content: string;
  tagList: string[];
  remark: string;
  parentNodeId: string;
  createTime: string;
}
```

### 8.3 DisplayMode

```typescript
type DisplayMode = 'inner' | 'popover' | 'drawer';
```

## 九、API 调用

### 9.1 前端代理配置

- 开发环境前端端口 `5173`，生产环境由 Docker nginx 提供，端口 `8080`
- API 基础地址由 `VITE_API_BASE_URL` 决定，缺省回落 `/api/v1`；后端端口 `8000`
- 开发环境若将 `VITE_API_BASE_URL` 设为相对路径 `/api/v1`，则走 Vite 代理：

```typescript
// vite.config.ts
server: {
  port: 5173,
  proxy: {
    '/api': {
      target: 'http://localhost:8000',
      changeOrigin: true,
    },
  },
}
```

> 若 `VITE_API_BASE_URL` 设为 `http://localhost:8000/api/v1`（浏览器直连），后端 `CORS_ORIGINS` 必须包含 `http://localhost:5173`；生产环境同源 `/api/v1` 由 nginx 转发到 `backend:8000`。

### 9.2 调用方式

- 前端使用 Zustand 管理 UI 状态，业务数据经 `features/mindmap/api.ts`、`features/git/api.ts`、`utils/api.ts` 调用后端 `/api/v1`
- 后端 API 将数据持久化到 **PostgreSQL 主库**（Neo4j 仅保留健康检查，可选，不保存主数据）
- 数据导入导出调用后端接口（`/api/v1/maps/import`、`/api/v1/maps/export`），不再基于 localStorage 数据

## 十、浏览器兼容性

- Chrome 90+
- Firefox 88+
- Safari 14+
- Edge 90+
