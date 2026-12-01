"""模块 D：脑图节点编辑业务逻辑（'ROOT' 语义：重命名=改地图标题，不可删除）。

双模式（0002_maps_mode）分发：
  fs：全部走磁盘 IO（mkdir/mvdir/rmdir）
  db：沿用旧 DB 树语义（INSERT/UPDATE/DELETE nodes 表）
"""

import uuid
from pathlib import Path as _P

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.fs.service import mkdir as fs_mkdir, mvdir as fs_mvdir, rmdir as fs_rmdir
from app.api.v1.mindmap.repository import MindmapRepository
from app.api.v1.mindmap.schemas.maps import TreeNodeOut
from app.api.v1.mindmap.schemas.nodes import NodeCreateIn, NodeRenameIn
from app.api.v1.mindmap.service.common import (
    assert_sibling_unique,
    build_map_out,
    clean_name,
    parse_node_ref,
    require_map,
)
from app.core.constants import FS_DIR_PREFIX, FS_NODE_PREFIX, NODE_ROOT_ID
from app.core.fsid import decode_fs_id, encode_fs_id
from app.core.exceptions import BadRequestError, NotFoundError


class NodesService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = MindmapRepository(session)

    # ------------------------------------------------------------- D-1 新增子节点
    async def create_node(self, map_id: uuid.UUID, payload: NodeCreateIn) -> TreeNodeOut:
        map_row = await require_map(self.repo, map_id)

        if map_row.mode == "fs":
            # fs 模式：mkdir 父节点 path + 新 name
            name = clean_name(payload.name)
            parent_path = await self._resolve_fs_parent_path(map_row, payload.parent_id)
            # 新节点相对路径 = parent_path / name（父为 ROOT 时 parent_path 已是 fs_path）
            base = parent_path or (map_row.fs_path or "")
            new_rel = f"{base}/{name}" if base else name
            await fs_mkdir(new_rel)
            return TreeNodeOut(
                id=encode_fs_id(FS_DIR_PREFIX, new_rel),
                name=name,
                props=[],
                children=[],
            )

        # db 模式（旧实现）
        name = clean_name(payload.name)
        parent_id: uuid.UUID | None = None
        if payload.parent_id != NODE_ROOT_ID:
            parent_id = parse_node_ref(payload.parent_id)
            if parent_id is None or await self.repo.get_node(map_id, parent_id) is None:
                raise NotFoundError("父节点不存在")
        await assert_sibling_unique(self.repo, map_id, parent_id, name)
        sort_order = await self.repo.next_sort_order(map_id, parent_id)
        row = await self.repo.create_node(
            map_id=map_id, parent_id=parent_id, name=name, sort_order=sort_order
        )
        await self.session.commit()
        return TreeNodeOut(id=str(row.id), name=row.name, props=[], children=[])

    # ------------------------------------------------------------- D-2 重命名节点
    async def rename_node(
        self, map_id: uuid.UUID, node_id: str, payload: NodeRenameIn
    ) -> TreeNodeOut | dict:
        map_row = await require_map(self.repo, map_id)
        name = clean_name(payload.name)

        if map_row.mode == "fs":
            # ROOT = 地图目录本身，重命名 ROOT 必须让 title = 新目录名 = 磁盘目录名
            if node_id == NODE_ROOT_ID:
                # fs 模式：ROOT 重命名 = 改磁盘目录名 → 后端强校验 title 必须等于新目录名
                if not map_row.fs_path:
                    raise BadRequestError("fs 模式地图未绑定 fs_path")
                new_parent = _P(map_row.fs_path).parent
                new_rel = str(new_parent / name) if str(new_parent) != "." else name
                await fs_mvdir(map_row.fs_path, new_rel)
                # 同步更新 maps.fs_path + maps.title
                await self.repo.update_map(map_id, fs_path=new_rel, title=name, sync_at=self._now())
                await self.session.commit()
                return TreeNodeOut(
                    id=encode_fs_id(FS_DIR_PREFIX, new_rel), name=name, props=[], children=[]
                )

            # 子节点重命名 = mvdir（node_id 为 fs 模式合成 id，解码后得到相对路径）
            node_rel_path = await self._resolve_fs_node_path(map_row, node_id)
            parent = _P(node_rel_path).parent
            new_rel = str(parent / name)
            await fs_mvdir(node_rel_path, new_rel)
            return TreeNodeOut(
                id=encode_fs_id(FS_DIR_PREFIX, new_rel), name=name, props=[], children=[]
            )

        # db 模式（旧实现）
        if node_id == NODE_ROOT_ID:
            existing = await self.repo.get_map_by_title(name)
            if existing is not None and existing.id != map_row.id:
                raise BadRequestError("地图名称已存在")
            map_row.title = name
            await self.session.commit()
            nodes = await self.repo.list_nodes(map_row.id)
            props = await self.repo.list_props(map_row.id)
            repo_name = None
            if map_row.repo_id is not None:
                git_repo = await self.repo.get_git_repo(map_row.repo_id)
                repo_name = git_repo.name if git_repo else None
            return build_map_out(map_row, nodes, props, repo_name)

        node_id_uuid = parse_node_ref(node_id)
        node = await self.repo.get_node(map_id, node_id_uuid)  # type: ignore[arg-type]
        if node is None:
            raise NotFoundError("节点不存在")
        await assert_sibling_unique(
            self.repo, map_id, node.parent_id, name, exclude_id=node.id
        )
        node.name = name
        await self.session.commit()
        props = await self.repo.list_props(map_row.id)
        from app.api.v1.mindmap.service.common import prop_out as _prop_out
        own = [_prop_out(p) for p in props if p.node_id == node.id]
        return TreeNodeOut(id=str(node.id), name=node.name, props=own, children=[])

    # ------------------------------------------------------------- D-3 删除节点
    async def delete_node(self, map_id: uuid.UUID, node_id: str) -> None:
        map_row = await require_map(self.repo, map_id)
        if node_id == NODE_ROOT_ID:
            raise BadRequestError("根节点不可删除")

        if map_row.mode == "fs":
            node_rel_path = await self._resolve_fs_node_path(map_row, node_id)
            await fs_rmdir(node_rel_path)
            return  # fs 模式下删完磁盘就完了，不碰 DB

        # db 模式
        nid = parse_node_ref(node_id)
        node = await self.repo.get_node(map_id, nid)  # type: ignore[arg-type]
        if node is None:
            raise NotFoundError("节点不存在")
        await self.repo.delete_node(node.id)
        await self.session.commit()

    # ------------------------------------------------------------- 辅助：fs 模式路径解析
    async def _resolve_fs_parent_path(self, map_row, parent_id: str) -> str:
        """D-1 父节点相对路径解析：ROOT → fs_path；fs 模式合成 id → 解码路径。"""
        if parent_id == NODE_ROOT_ID:
            return map_row.fs_path or ""
        if parent_id.startswith(FS_DIR_PREFIX) or parent_id.startswith(FS_NODE_PREFIX):
            _, rel = decode_fs_id(parent_id)
            return rel
        # 旧 DB 模式 node_id 传入 → 退回地图根目录
        return map_row.fs_path or ""

    async def _resolve_fs_node_path(self, map_row, node_id: str) -> str:
        """fs 模式下 node_id → 相对路径。"""
        if node_id == NODE_ROOT_ID:
            return map_row.fs_path or ""
        if node_id.startswith(FS_DIR_PREFIX) or node_id.startswith(FS_NODE_PREFIX):
            _, rel = decode_fs_id(node_id)
            return rel
        raise BadRequestError(
            f"fs 模式下 node_id 应为 {FS_DIR_PREFIX}/{FS_NODE_PREFIX} 前缀的合成 id，当前 {node_id}"
        )

    def _now(self):
        from datetime import datetime, timezone
        return datetime.now(timezone.utc)
