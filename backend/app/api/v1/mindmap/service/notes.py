"""模块 F：文档内容编辑模式业务逻辑（笔记结构化读写）。

双模式（0002_maps_mode）分发：
  fs 模式 + doc=true   → 按需调 fs/service.py 的 doc_content / write_doc_content
  db 模式              → 沿用旧 DB props.note_content 语义
"""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.fs.service import doc_content as fs_doc_content, write_doc_content as fs_write_doc_content
from app.api.v1.mindmap.repository import MindmapRepository
from app.api.v1.mindmap.schemas.notes import NoteOut
from app.api.v1.mindmap.service.common import (
    prop_out,
    require_map,
    require_prop,
)
from app.core.constants import FS_DOC_PREFIX
from app.core.exceptions import BadRequestError
from app.core.fsid import decode_fs_id


class NotesService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = MindmapRepository(session)

    async def _fs_prop_path(self, prop_id: str) -> str:
        """fs 模式下 prop_id（fs-doc-<b64>）→ md 文件相对路径。"""
        if prop_id.startswith(FS_DOC_PREFIX):
            _, rel = decode_fs_id(prop_id)
            return rel
        raise BadRequestError(
            f"fs 模式下 prop_id 应为 {FS_DOC_PREFIX} 前缀的合成 id，当前: {prop_id}"
        )

    # ------------------------------------------------------------- F-1 读取笔记
    async def get_note(
        self, map_id: uuid.UUID, node_id: str, prop_id: str
    ) -> NoteOut:
        map_row = await require_map(self.repo, map_id)

        if map_row.mode == "fs":
            prop_path = await self._fs_prop_path(prop_id)
            doc_out = await fs_doc_content(prop_path)
            # node_path：以地图根目录为基准裁掉前缀（fs_path 可能是相对或绝对路径）
            from pathlib import Path as _P

            from app.api.v1.fs.service import _abs

            try:
                rel = _P(prop_path).relative_to(_abs(map_row.fs_path or "")).as_posix()
            except ValueError:
                rel = _P(prop_path).name
            node_path_parts = rel.split("/")[:-1]  # 去掉文件名
            node_path = (
                " > ".join([map_row.title, *node_path_parts])
                if node_path_parts
                else map_row.title
            )
            return NoteOut(
                label=doc_out.name.replace(".md", ""),
                node_path=node_path,
                content=doc_out.content,
                tags=[],
                remark="",
                doc=True,
                doc_path=prop_path,
            )

        # db 模式（旧实现）
        prop = await require_prop(self.repo, map_id, node_id, prop_id)
        return NoteOut(
            label=prop.label,
            node_path=await self._node_path(map_row, prop.node_id),
            content=prop.note_content,
            tags=list(prop.note_tags or []),
            remark=prop.note_remark,
            doc=prop.doc,
            doc_path=prop.doc_path,
        )

    # ------------------------------------------------------------- F-2 保存笔记
    async def update_note(
        self, map_id: uuid.UUID, node_id: str, prop_id: str, payload
    ):
        map_row = await require_map(self.repo, map_id)

        if map_row.mode == "fs":
            prop_path = await self._fs_prop_path(prop_id)
            await fs_write_doc_content(prop_path, payload.content or "")
            from app.api.v1.mindmap.schemas.maps import TreeNodePropOut, NotePayloadOut
            return TreeNodePropOut(
                prop_id=prop_id,
                label=prop_path.split("/")[-1].replace(".md", ""),
                note=NotePayloadOut(c=payload.content or "", t=list(payload.tags or []), r=payload.remark or ""),
                doc=True,
                path=prop_path,
            )

        # db 模式
        prop = await require_prop(self.repo, map_id, node_id, prop_id)
        prop.note_content = payload.content or ""
        if payload.tags is not None:
            prop.note_tags = list(payload.tags)
        if payload.remark is not None:
            prop.note_remark = payload.remark or ""
        await self.session.commit()
        return prop_out(prop)

    # ------------------------------------------------------------- DB 模式辅助
    async def _node_path(self, map_row, node_id: uuid.UUID | None) -> str:
        """所属节点层级路径（' > ' 分隔）；地图级属性返回地图标题。"""
        if node_id is None:
            return map_row.title
        names: list[str] = []
        current = await self.repo.get_node(map_row.id, node_id)
        while current is not None:
            names.append(current.name)
            if current.parent_id is None:
                break
            current = await self.repo.get_node(map_row.id, current.parent_id)
        names.reverse()
        return " > ".join([map_row.title, *names])
