"""模块 E：属性与文档编辑 schemas。

fs 模式（磁盘真源）下属性即磁盘上的 .md 文件，新增/改名只需要 label，
正文由 PUT /docs/write 直接写盘，因此 note 为可选字段。
db 模式下 note 依旧生效（默认空 payload）。
"""

from pydantic import BaseModel, Field

from app.api.v1.mindmap.schemas.maps import NotePayloadIn, TreeNodePropOut

PropOut = TreeNodePropOut


class PropCreateIn(BaseModel):
    label: str = Field(min_length=1, max_length=30)
    # fs 模式可不传（正文落磁盘）；db 模式缺省为空笔记
    note: NotePayloadIn = Field(default_factory=NotePayloadIn)


class PropUpdateIn(BaseModel):
    label: str = Field(min_length=1, max_length=30)
    note: NotePayloadIn | None = None
