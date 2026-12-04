# 原型界面归档

本目录归档 LinkMind 前端原型的完整静态版本，便于设计评审、交互对照与回归参考。

## 文件说明

| 文件 | 对应 React 页面 | 功能 |
|------|-----------------|------|
| `demo-mindmap.html` | `#/`、`#/map/:datasetId` | 首页知识地图卡片、脑图画布、节点属性抽屉、目录导入、Git 状态徽标；**「Git 管理」入口位于脑图页顶部工具栏（首页不展示）** |
| `demo-note.html` | `#/note` | Markdown 笔记阅读、文档大纲、滚动高亮 |
| `demo-git.html` | `#/git` | 工程 Git 识别、一键初始化、变更暂存/提交、拉取/推送/fetch、分支管理、远程地址查看与修改、冲突解决、GitFlow 分支视图与提交历史 |
| `index.html` | - | 三张原型的入口导航 |

## Git 管理原型说明（2026-12-04）

- 入口：从 `demo-mindmap.html` 进入任意脑图后，点击顶部工具栏「Git 管理」，会携带当前脑图名称打开 `demo-git.html`。
- 当前分支：仅在 Git 工作台顶栏固定展示（如「当前分支 feature/git-management ↑2 ↓1」），切换分支后即时更新；脑图页不展示分支标识。
- 返回导航：Git 工作台顶栏提供「← 返回脑图」与「返回首页」。「返回脑图」通过 `demo-mindmap.html?map=<脑图标题>` 直接回到对应脑图视图；「返回首页」回到脑图首页。
- 识别：原型顶部展示「当前工程目录 `/coding/linkmind`」与「父级目录 `/coding`」的 `.git` 检测结果，并提供演示状态切换：
  - `已管理 · 当前工程`：仓库根目录为当前工程；
  - `已管理 · 父级目录`：当前工程未直接纳管，提交会作用于父级仓库，界面给出警示；
  - `未初始化`：两个目录均未检测到 `.git`，展示「一键初始化」表单。
- 已初始化工作台包含五个标签页：变更、分支、远程、冲突、GitFlow / 历史。
- 文件差异：变更列表展示每个文件的 `+N / -M` 行级统计；点击文件名打开行级差异查看器，展示新增（绿色）、删除（红色）、上下文行及冲突标记，并区分已暂存/工作区状态。
- 所有操作均为前端演示，不会执行真实 Git 命令；演示状态保存在 `localStorage`，键为 `lm-demo-git-wb-v1`，可通过顶栏「重置演示」恢复初始数据。

### 正式实现建议接口（待确认后再开发）

| 能力 | 建议接口 |
|------|----------|
| 仓库识别 / 状态 | `GET /api/v1/git/status?path=`（返回仓库根目录、当前分支、ahead/behind、变更列表） |
| 一键初始化 | `POST /api/v1/git/init`（初始分支、远程地址、.gitignore、首次提交） |
| 远程管理 | `GET /api/v1/git/remote`、`PUT /api/v1/git/remote` |
| 分支管理 | `GET /api/v1/git/branches`、`POST /api/v1/git/branches`（创建/切换/合并/删除） |
| 暂存 / 提交 | `POST /api/v1/git/stage`、`POST /api/v1/git/unstage`、`POST /api/v1/git/commit` |
| 同步 | `POST /api/v1/git/fetch`、`POST /api/v1/git/pull`、`POST /api/v1/git/push` |
| 冲突解决 | `GET /api/v1/git/conflicts`、`POST /api/v1/git/conflicts/resolve`、`POST /api/v1/git/merge/continue`、`POST /api/v1/git/merge/abort` |
| 历史 / GitFlow | `GET /api/v1/git/log`、`GET /api/v1/git/graph` |

### 待确认事项

1. Git 入口打开形态：当前原型为「脑图页工具栏 → 独立 Git 工作台页（对应正式路由 `#/git`）」；如希望改为脑图页内右侧抽屉，可在确认后调整。
2. 父级目录被识别为仓库时：是否允许直接操作，或仅提示并要求用户显式确认仓库边界。
3. 冲突解决方式：原型提供「采用本地 / 采用远端 / 手工编辑」，正式实现是否接入三栏合并编辑器。

## 来源与版本

- 源文件：`frontend/public/demo-mindmap.html`、`demo-git.html`、`demo-note.html`
- 归档方式：原样复制；Git 管理原型于 2026-12-04 按新需求重构
- 归档时间：2026-11-25
- 原型中的 Git 数据存储在浏览器 `localStorage`，key 为 `lm-demo-git-v1`（脑图徽标）与 `lm-demo-git-wb-v1`（Git 工作台）

## 打开方式

1. 直接双击 `index.html` 或任一 HTML 文件，用浏览器打开。
2. 原型为纯静态页面，样式与脚本均内联，无需构建。
3. `demo-mindmap.html` 的「目录导入」会请求 `/api/v1/fs/dirs`，需要后端服务已启动并通过同源访问；其余功能可离线体验。

## 与正式实现的差异

- 正式前端采用 React 18 + TypeScript + HashRouter，页面位于 `frontend/src/pages/`。
- 正式 Git 管理对接后端真实接口（`/api/v1/git/*`），执行服务器上的真实 Git 操作；原型仅使用本地演示数据。
- 正式脑图复用 AntV X6 画布，按层级下钻承载原型中的递归节点结构。
- 正式笔记页由 `features/notes/markdown.ts` 渲染，规则与原型保持一致。
