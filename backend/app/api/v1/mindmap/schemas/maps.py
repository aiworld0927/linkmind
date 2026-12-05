"""模块 C：知识地图 schemas（契约见 docs/15 模块 C 与数据模型定义）。

双模式（0002_maps_mode）：
  fs = 磁盘真源：title=目录名，nodes/props 由 fs.tree 构造，不查 DB
  db = DB 真源  ：沿用旧 DB 树语义，可覆盖磁盘
"""

import uuid
from datetime import datetime

from pydantic import BaseModel, Field, model_validator


class NotePayloadOut(BaseModel):
    """前端 NotePayload 原样字段名（types/index.ts L1-5）。"""

    c: str = ""
    t: list[str] = []
    r: str = ""


class TreeNodePropOut(BaseModel):
    prop_id: str
    label: str
    note: NotePayloadOut
    doc: bool | None = False
    path: str | None = None


class TreeNodeOut(BaseModel):
    id: str
    name: str
    props: list[TreeNodePropOut] = []
    children: list["TreeNodeOut"] = []


class RepoRefOut(BaseModel):
    id: str
    name: str


class MapOut(BaseModel):
    """TreeMap：地图 + 地图级属性 + 完整递归节点树。

    双模式区分：
      mode='fs' 时，nodes / props 由后端调 fs.tree 构造；
      mode='db' 时，nodes / props 由后端查 DB 构造。
      fs_path 用于 fs 模式定位磁盘目录。
    """

    id: str
    title: str
    desc: str | None = None
    props: list[TreeNodePropOut] = []
    nodes: list[TreeNodeOut] = []
    repo: RepoRefOut | None = None
    # ---- 双模式（0002_maps_mode） ----
    mode: str = "fs"                   # fs / db
    fs_path: str | None = None          # fs 模式下定位磁盘目录
    tree_unavailable: bool = False      # fs 模式下目录丢失时为 True（前端渲染红 banner）


class MapSummaryOut(BaseModel):
    """C-1 列表项：含聚合计数 + 双模式标记。"""

    id: str
    title: str
    desc: str
    node_count: int = 0
    prop_count: int = 0
    repo: RepoRefOut | None = None
    mode: str = "fs"
    fs_path: str | None = None


class MapTrashOut(BaseModel):
    """回收站地图（C-20）：软删除后的地图摘要。"""

    id: str
    title: str
    desc: str | None = None
    node_count: int = 0
    prop_count: int = 0
    mode: str = "fs"
    fs_path: str | None = None
    deleted_at: datetime | None = None


class MapExportOut(BaseModel):
    """C-8 导出（exportedAt 保持契约 camelCase 输出）。"""

    app: str = "linkmind"
    version: int = 1
    exported_at: datetime = Field(
        default_factory=lambda: datetime.now(), serialization_alias="exportedAt"
    )
    maps: list[MapOut] = []


# ------------------------------------------------------------------ 请求体
class NotePayloadIn(BaseModel):
    c: str = Field(default="", description="笔记正文（Markdown）")
    t: list[str] = Field(default_factory=list, description="标签列表")
    r: str = Field(default="", max_length=60, description="备注")


class TreeNodePropIn(BaseModel):
    prop_id: uuid.UUID | None = None
    label: str = Field(min_length=1, max_length=30)
    # db 模式下必填；fs 模式下可为 None（正文直接落磁盘，note 不写 DB）
    note: NotePayloadIn | None = None
    doc: bool | None = False
    # fs 模式下：md 文件相对 KNOWLEDGE_ROOT 的路径
    path: str | None = None


class TreeNodeIn(BaseModel):
    id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=30)
    props: list[TreeNodePropIn] = []
    children: list["TreeNodeIn"] = []


class MapCreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=30)
    desc: str = Field(default="", max_length=80)


class RepoRefIn(BaseModel):
    id: uuid.UUID
    name: str | None = None


class MapUpdateIn(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=30)
    desc: str | None = Field(default=None, max_length=80)
    repo: RepoRefIn | None = None


class TreeSaveIn(BaseModel):
    """C-6 整树批量保存：Body 为完整 TreeMap.nodes（仅 db 模式）。"""

    nodes: list[TreeNodeIn] = []


class MapImportIn(BaseModel):
    """C-7 地图导入：目录来源或直接提交转换后的 TreeMap。

    双模式：
      - mode='fs'（默认）：只创建 maps 根注册，title 强制=目录名，不写 nodes/props
      - mode='db'：扫目录全落 DB（与旧实现一致）
    """

    # ---- 模式与元信息 ----
    mode: str = Field(default="fs", pattern="^(fs|db)$")
    title: str | None = Field(default=None, min_length=1, max_length=30)
    desc: str = Field(default="", max_length=80)
    repo_id: uuid.UUID | None = None

    # ---- 目录来源 ----
    # 相对 KNOWLEDGE_ROOT 的路径，或服务器绝对路径（导入弹窗可选其他根目录）；
    # fs 模式必填且不能为文件系统根目录
    path: str | None = Field(default=None, max_length=1024)

    # ---- db 模式专用：直接提交 TreeMap（优先级高于 path）----
    props: list[TreeNodePropIn] | None = None
    nodes: list[TreeNodeIn] | None = None

    @model_validator(mode="after")
    def _require_source(self) -> "MapImportIn":
        if self.nodes is None and not self.path:
            raise ValueError("请提供 path（目录导入），或直接提交 nodes（TreeMap）")
        return self


TreeNodeOut.model_rebuild()
TreeNodeIn.model_rebuild()


class MapImportGitIn(BaseModel):
    """POST /maps/import-git：从 Git 仓库地址克隆目录并注册为磁盘真源地图。"""

    url: str = Field(min_length=1, max_length=1024, description="Git 仓库地址（http/https/ssh/git）")
    branch: str | None = Field(default=None, max_length=120, description="分支；留空使用默认分支")
    name: str | None = Field(
        default=None,
        max_length=30,
        description="导入后的目录名；留空从仓库地址推导",
    )
    desc: str = Field(default="", max_length=80)


class MapImportTextIn(BaseModel):
    """POST /maps/import-text：TXT 大纲文本 → DB 真源知识地图。

    格式说明见 app/api/v1/mindmap/service/text_import.py 模块注释
    （缩进大纲 / Markdown 列表 / Markdown 标题 均可）。
    """

    content: str = Field(min_length=1, description="大纲文本内容（UTF-8）；第一行 = 知识地图名称")
    title: str | None = Field(
        default=None,
        max_length=30,
        description="地图名称；缺省取文本第一行（第一行同时作为根节点名，不落为子节点）",
    )
    desc: str = Field(default="", max_length=80)


class MapOutlineIn(BaseModel):
    """PUT /maps/{id}/outline：TXT 大纲整体替换地图结构（仅 DB 真源）。"""

    content: str = Field(min_length=1, description="大纲文本；第一行 = 知识地图名称")
    title: str | None = Field(default=None, max_length=30)
