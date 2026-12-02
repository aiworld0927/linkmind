"""知识地图聚合域数据访问（全部 AsyncSession + SQLAlchemy 2.0 风格）。"""

import uuid
from datetime import datetime

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.git.models import GitRepoModel
from app.api.v1.mindmap.models import MapModel, NodeModel, PropModel


class MindmapRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ------------------------------------------------------------- maps
    async def list_maps(self, keyword: str | None = None) -> list[MapModel]:
        """未删除的地图（回收站中的行不返回）。"""
        stmt = select(MapModel).where(MapModel.deleted_at.is_(None)).order_by(MapModel.created_at)
        if keyword:
            stmt = stmt.where(MapModel.title.ilike(f"%{keyword}%"))
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def list_deleted_maps(self) -> list[MapModel]:
        """回收站列表：按删除时间倒序。"""
        result = await self.session.execute(
            select(MapModel)
            .where(MapModel.deleted_at.is_not(None))
            .order_by(MapModel.deleted_at.desc())
        )
        return list(result.scalars().all())

    async def get_map(
        self, map_id: uuid.UUID, include_deleted: bool = False
    ) -> MapModel | None:
        stmt = select(MapModel).where(MapModel.id == map_id)
        if not include_deleted:
            stmt = stmt.where(MapModel.deleted_at.is_(None))
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def get_map_by_title(self, title: str) -> MapModel | None:
        """按标题查未删除地图（与部分唯一索引 ux_maps_title_active 一致）。"""
        result = await self.session.execute(
            select(MapModel).where(
                MapModel.title == title, MapModel.deleted_at.is_(None)
            )
        )
        return result.scalar_one_or_none()

    async def node_counts(self, include_deleted: bool = False) -> dict[uuid.UUID, int]:
        """按地图统计节点数；默认不含软删除行（回收站统计时传 include_deleted=True）。"""
        stmt = select(NodeModel.map_id, func.count())
        if not include_deleted:
            stmt = stmt.where(NodeModel.deleted_at.is_(None))
        result = await self.session.execute(stmt.group_by(NodeModel.map_id))
        return {row[0]: int(row[1]) for row in result.all()}

    async def prop_counts(self, include_deleted: bool = False) -> dict[uuid.UUID, int]:
        stmt = select(PropModel.map_id, func.count())
        if not include_deleted:
            stmt = stmt.where(PropModel.deleted_at.is_(None))
        result = await self.session.execute(stmt.group_by(PropModel.map_id))
        return {row[0]: int(row[1]) for row in result.all()}

    async def create_map(
        self,
        *,
        title: str,
        desc: str,
        mode: str = "fs",
        fs_path: str | None = None,
        repo_id: uuid.UUID | None = None,
    ) -> MapModel:
        """创建地图。mode='fs' 时必须同时传 fs_path；mode='db' 时 fs_path 可选但推荐传。"""
        row = MapModel(title=title, desc=desc, repo_id=repo_id, mode=mode, fs_path=fs_path)
        self.session.add(row)
        await self.session.flush()
        return row

    async def update_map(
        self,
        map_id: uuid.UUID,
        *,
        title: str | None = None,
        desc: str | None = None,
        mode: str | None = None,
        fs_path: str | None = None,
        sync_at: datetime | None = None,
    ) -> MapModel:
        """更新地图元信息（用于 C-3 常规修改、C-16/C-17 模式切换）。"""
        stmt = update(MapModel).where(MapModel.id == map_id)
        if title is not None:
            stmt = stmt.values(title=title)
        if desc is not None:
            stmt = stmt.values(desc=desc)
        if mode is not None:
            stmt = stmt.values(mode=mode)
        if fs_path is not None:
            stmt = stmt.values(fs_path=fs_path)
        if sync_at is not None:
            stmt = stmt.values(sync_at=sync_at)
        await self.session.execute(stmt)
        return await self.session.get(MapModel, map_id)  # type: ignore[return-value]

    async def soft_delete_map(self, map_id: uuid.UUID, when: datetime) -> None:
        """软删除：地图及其 nodes/props 全部标记 deleted_at（不移除行）。"""
        await self.session.execute(
            update(MapModel)
            .where(MapModel.id == map_id, MapModel.deleted_at.is_(None))
            .values(deleted_at=when)
        )
        await self.session.execute(
            update(NodeModel)
            .where(NodeModel.map_id == map_id, NodeModel.deleted_at.is_(None))
            .values(deleted_at=when)
        )
        await self.session.execute(
            update(PropModel)
            .where(PropModel.map_id == map_id, PropModel.deleted_at.is_(None))
            .values(deleted_at=when)
        )

    async def hard_delete_map(self, map_id: uuid.UUID) -> None:
        """物理删除地图（回收站「永久删除」），nodes/props 由 FK CASCADE 清理。"""
        await self.session.execute(delete(MapModel).where(MapModel.id == map_id))

    async def restore_map(self, map_id: uuid.UUID) -> None:
        """从回收站恢复：把 maps/nodes/props 的 deleted_at 置为 NULL。"""
        await self.session.execute(
            update(MapModel)
            .where(MapModel.id == map_id, MapModel.deleted_at.is_not(None))
            .values(deleted_at=None)
        )
        await self.session.execute(
            update(NodeModel)
            .where(NodeModel.map_id == map_id, NodeModel.deleted_at.is_not(None))
            .values(deleted_at=None)
        )
        await self.session.execute(
            update(PropModel)
            .where(PropModel.map_id == map_id, PropModel.deleted_at.is_not(None))
            .values(deleted_at=None)
        )

    async def purge_nodes_and_props(self, map_id: uuid.UUID) -> None:
        """清理旧 DB 树（mode 切换 / 覆盖磁盘前调用）。"""
        # nodes 有 FK CASCADE 到 props，删 nodes 会连带删 props；删 maps 同理。
        # 这里删 nodes 即可（props CASCADE），保持显式、可读。
        await self.session.execute(delete(NodeModel).where(NodeModel.map_id == map_id))
        await self.session.execute(delete(PropModel).where(PropModel.map_id == map_id))

    # ------------------------------------------------------------- git repo ref
    async def get_git_repo(self, repo_id: uuid.UUID) -> GitRepoModel | None:
        return await self.session.get(GitRepoModel, repo_id)

    # ------------------------------------------------------------- nodes（保留，db 模式用）
    async def list_nodes(
        self, map_id: uuid.UUID, include_deleted: bool = False
    ) -> list[NodeModel]:
        stmt = select(NodeModel).where(NodeModel.map_id == map_id)
        if not include_deleted:
            stmt = stmt.where(NodeModel.deleted_at.is_(None))
        result = await self.session.execute(
            stmt.order_by(NodeModel.sort_order, NodeModel.created_at)
        )
        return list(result.scalars().all())

    async def get_node(
        self, map_id: uuid.UUID, node_id: uuid.UUID, include_deleted: bool = False
    ) -> NodeModel | None:
        stmt = select(NodeModel).where(
            NodeModel.map_id == map_id, NodeModel.id == node_id
        )
        if not include_deleted:
            stmt = stmt.where(NodeModel.deleted_at.is_(None))
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def find_sibling(
        self,
        map_id: uuid.UUID,
        parent_id: uuid.UUID | None,
        name: str,
        exclude_id: uuid.UUID | None = None,
    ) -> NodeModel | None:
        stmt = select(NodeModel).where(
            NodeModel.map_id == map_id, NodeModel.name == name
        )
        stmt = stmt.where(
            NodeModel.parent_id.is_(None)
            if parent_id is None
            else NodeModel.parent_id == parent_id
        )
        if exclude_id is not None:
            stmt = stmt.where(NodeModel.id != exclude_id)
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def next_sort_order(
        self, map_id: uuid.UUID, parent_id: uuid.UUID | None
    ) -> int:
        stmt = select(func.max(NodeModel.sort_order)).where(NodeModel.map_id == map_id)
        stmt = stmt.where(
            NodeModel.parent_id.is_(None)
            if parent_id is None
            else NodeModel.parent_id == parent_id
        )
        current = (await self.session.execute(stmt)).scalar_one()
        return (current or 0) + 1

    async def create_node(
        self,
        *,
        map_id: uuid.UUID,
        parent_id: uuid.UUID | None,
        name: str,
        sort_order: int,
        node_id: uuid.UUID | None = None,
    ) -> NodeModel:
        row = NodeModel(
            map_id=map_id,
            parent_id=parent_id,
            name=name,
            sort_order=sort_order,
        )
        if node_id is not None:
            row.id = node_id
        self.session.add(row)
        await self.session.flush()
        return row

    async def delete_node(self, node_id: uuid.UUID) -> None:
        await self.session.execute(delete(NodeModel).where(NodeModel.id == node_id))

    async def delete_nodes_by_map(self, map_id: uuid.UUID) -> None:
        """整树重建用：删除全部节点（props 由 FK CASCADE 级联删除）。"""
        await self.session.execute(delete(NodeModel).where(NodeModel.map_id == map_id))

    # ------------------------------------------------------------- props（保留，db 模式用）
    async def list_props(
        self, map_id: uuid.UUID, include_deleted: bool = False
    ) -> list[PropModel]:
        stmt = select(PropModel).where(PropModel.map_id == map_id)
        if not include_deleted:
            stmt = stmt.where(PropModel.deleted_at.is_(None))
        result = await self.session.execute(stmt.order_by(PropModel.created_at))
        return list(result.scalars().all())

    async def get_prop(
        self, map_id: uuid.UUID, prop_id: uuid.UUID, include_deleted: bool = False
    ) -> PropModel | None:
        stmt = select(PropModel).where(
            PropModel.map_id == map_id, PropModel.id == prop_id
        )
        if not include_deleted:
            stmt = stmt.where(PropModel.deleted_at.is_(None))
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def create_prop(
        self,
        *,
        map_id: uuid.UUID,
        node_id: uuid.UUID | None,
        label: str,
        note_content: str,
        note_tags: list[str],
        note_remark: str,
        doc: bool = False,
        doc_path: str | None = None,
        prop_id: uuid.UUID | None = None,
    ) -> PropModel:
        row = PropModel(
            map_id=map_id,
            node_id=node_id,
            label=label,
            note_content=note_content,
            note_tags=note_tags,
            note_remark=note_remark,
            doc=doc,
            doc_path=doc_path,
        )
        if prop_id is not None:
            row.id = prop_id
        self.session.add(row)
        await self.session.flush()
        return row

    async def delete_prop(self, prop_id: uuid.UUID) -> None:
        await self.session.execute(delete(PropModel).where(PropModel.id == prop_id))
