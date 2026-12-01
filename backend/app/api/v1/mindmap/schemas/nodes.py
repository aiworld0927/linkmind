"""模块 D：脑图节点编辑 schemas。"""

import uuid

from pydantic import BaseModel, Field, field_validator

from app.api.v1.mindmap.schemas.maps import MapOut, TreeNodeOut
from app.core.constants import FS_DIR_PREFIX, FS_NODE_PREFIX

NodeOut = TreeNodeOut


class NodeCreateIn(BaseModel):
    parent_id: str = Field(
        description="'ROOT' 表示挂地图根级；db 模式为父节点 uuid；fs 模式为路径型 id（fs-dir-<相对路径>）"
    )
    name: str = Field(min_length=1, max_length=30)

    @field_validator("parent_id")
    @classmethod
    def _validate_parent(cls, value: str) -> str:
        if value == "ROOT":
            return value
        # fs 模式（磁盘真源）：node id 为路径型合成 id，不做 uuid 校验
        if value.startswith(FS_NODE_PREFIX) or value.startswith(FS_DIR_PREFIX):
            return value
        try:
            uuid.UUID(value)
        except ValueError as exc:
            raise ValueError(
                "parent_id 必须为 'ROOT'、合法 uuid 或 fs 模式路径型 id"
            ) from exc
        return value


class NodeRenameIn(BaseModel):
    name: str = Field(min_length=1, max_length=30)


# D-2 响应：node_id='ROOT' 时返回 MapOut（改地图标题），否则返回 TreeNodeOut
NodeRenameData = TreeNodeOut | MapOut
