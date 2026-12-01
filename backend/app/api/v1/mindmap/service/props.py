"""模块 E：属性与文档编辑业务逻辑（node_id='ROOT' → 地图级属性）。

双模式（0002_maps_mode）分发：
  fs：touch_md / mv / rm_file（磁盘文件操作），只支持 doc=true 的 .md 属性
  db：沿用旧 DB props 表语义
"""

import uuid
from pathlib import Path as _P

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.fs.service import (
    mv_file as fs_mv_file,
    rm_file as fs_rm_file,
    touch_md as fs_touch_md,
)
from app.api.v1.mindmap.repository import MindmapRepository
from app.api.v1.mindmap.schemas.props import PropCreateIn, PropUpdateIn, PropOut
from app.api.v1.mindmap.service.common import (
    clean_name,
    prop_out,
    require_map,
    require_prop,
    resolve_node_ref,
)
from app.core.constants import FS_DIR_PREFIX, FS_DOC_PREFIX, FS_NODE_PREFIX, NODE_ROOT_ID
from app.core.exceptions import BadRequestError
from app.core.fsid import decode_fs_id, encode_fs_id


class PropsService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = MindmapRepository(session)

    # ------------------------------------------------------------- E-1 新增属性
    async def create_prop(self, map_id: uuid.UUID, node_id: str, payload):
        map_row = await require_map(self.repo, map_id)

        if map_row.mode == "fs":
            # fs 模式下：只允许 doc=true 的 md 文档属性
            # payload.label → 自动补 .md 后缀（不带后缀时）
            # fs_path：map_row.fs_path + 子节点路径 + label.md
            label = clean_name(payload.label)
            if not label.endswith(".md"):
                label = label + ".md"
            # 不允许自定义非 doc 属性（fs 模式没有对应磁盘物）
            doc_flag = getattr(payload, "doc", False)
            if not doc_flag and getattr(payload, "note", None) and getattr(payload.note, "c", ""):
                # 手写非 doc 属性 → 400
                raise BadRequestError("fs 模式只支持 md 文档属性，请切换到 DB 模式后可使用自定义属性")

            parent_dir_rel = await self._resolve_fs_node_dir(map_row, node_id)
            base = parent_dir_rel or (map_row.fs_path or "")
            file_rel = f"{base}/{label}" if base else label
            await fs_touch_md(file_rel)

            from app.api.v1.mindmap.schemas.maps import TreeNodePropOut, NotePayloadOut
            return TreeNodePropOut(
                prop_id=encode_fs_id(FS_DOC_PREFIX, file_rel),
                label=label[:-3] if label.endswith(".md") else label,
                note=NotePayloadOut(c="", t=[], r=""),
                doc=True,
                path=file_rel,
            )

        # db 模式
        await require_map(self.repo, map_id)
        node = await resolve_node_ref(self.repo, map_id, node_id)
        label = clean_name(payload.label)
        row = await self.repo.create_prop(
            map_id=map_id,
            node_id=node.id if node is not None else None,
            label=label,
            note_content=payload.note.c if payload.note else "",
            note_tags=list(payload.note.t or []),
            note_remark=(payload.note.r or "")[:60] if payload.note else "",
            doc=getattr(payload, "doc", False),
            doc_path=getattr(payload, "path", None),
        )
        await self.session.commit()
        return prop_out(row)

    # ------------------------------------------------------------- E-2 编辑属性
    async def update_prop(self, map_id: uuid.UUID, node_id: str, prop_id: str, payload):
        map_row = await require_map(self.repo, map_id)

        if map_row.mode == "fs":
            # fs 模式：只支持 label 改名（= mv .md 文件）；自定义非 doc 属性 → 400
            old_path = self._parse_fs_doc_path(prop_id)
            if not old_path:
                raise BadRequestError(f"fs 模式下 prop_id 应为 fs-doc-xxx 格式，当前 {prop_id}")
            new_label = clean_name(payload.label)
            if not new_label.endswith(".md"):
                new_label = new_label + ".md"
            new_path = str(_P(old_path).parent / new_label)
            # 文件改名（走 fs/service 的 mv_file：统一做绝对路径解析 + 安全校验）
            await fs_mv_file(old_path, new_path)

            from app.api.v1.mindmap.schemas.maps import TreeNodePropOut, NotePayloadOut
            return TreeNodePropOut(
                prop_id=encode_fs_id(FS_DOC_PREFIX, new_path),
                label=new_label[:-3],
                note=NotePayloadOut(c="", t=[], r=""),
                doc=True,
                path=new_path,
            )

        # db 模式
        await require_map(self.repo, map_id)
        prop = await require_prop(self.repo, map_id, node_id, prop_id)
        prop.label = clean_name(payload.label)
        if payload.note:
            prop.note_content = payload.note.c or ""
            prop.note_tags = list(payload.note.t or [])
            prop.note_remark = payload.note.r or ""
        await self.session.commit()
        return prop_out(prop)

    # ------------------------------------------------------------- E-3 删除属性
    async def delete_prop(self, map_id: uuid.UUID, node_id: str, prop_id: str) -> None:
        map_row = await require_map(self.repo, map_id)

        if map_row.mode == "fs":
            file_path = self._parse_fs_doc_path(prop_id)
            if not file_path:
                raise BadRequestError(f"fs 模式下 prop_id 应为 fs-doc-xxx 格式，当前 {prop_id}")
            from app.api.v1.fs.service import rm_file as fs_rm_file
            await fs_rm_file(file_path)
            return

        # db 模式
        await require_map(self.repo, map_id)
        prop = await require_prop(self.repo, map_id, node_id, prop_id)
        await self.repo.delete_prop(prop.id)
        await self.session.commit()

    # ------------------------------------------------------------- 辅助
    def _parse_fs_doc_path(self, prop_id: str) -> str | None:
        """fs 模式合成属性 id → md 相对路径（见 app/core/fsid.py）。"""
        if prop_id.startswith(FS_DOC_PREFIX):
            _, rel = decode_fs_id(prop_id)
            return rel
        return None

    async def _resolve_fs_node_dir(self, map_row, node_id: str) -> str:
        if node_id == NODE_ROOT_ID:
            return map_row.fs_path or ""
        if node_id.startswith(FS_DIR_PREFIX) or node_id.startswith(FS_NODE_PREFIX):
            _, rel = decode_fs_id(node_id)
            return rel
        return map_row.fs_path or ""
