"""知识地图聚合域 ORM：maps / nodes / props（docs/18 四）。

- 'ROOT' 为前端虚拟根节点，不落库：地图级属性 node_id 为 null；
- 删除地图/节点依靠 FK ondelete CASCADE 级联清理；
- 双模式（maps.mode）：fs=磁盘真源 / db=DB 真源。fs 模式下 nodes/props
  表保持 schema 但不再读写；db 模式沿用旧的 DB 树语义。
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin, uuid_pk


class MapModel(TimestampMixin, Base):
    """知识地图根注册。fs 模式下是目录注册记录；db 模式下是节点树根。

    软删除（回收站）：deleted_at 非空表示已删除、仅在回收站可见；
    title 的唯一性只约束未删除行（部分唯一索引 ux_maps_title_active）。
    """

    __tablename__ = "maps"
    __table_args__ = (
        Index(
            "ux_maps_title_active",
            "title",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index("ix_maps_deleted_at", "deleted_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    title: Mapped[str] = mapped_column(String(30), nullable=False)
    desc: Mapped[str] = mapped_column(String(80), server_default=text("''"), default="", nullable=False)
    repo_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("git_repos.id", ondelete="SET NULL"),
    )
    # ---- 双模式（0002_maps_mode） ----
    mode: Mapped[str] = mapped_column(
        String(8), server_default=text("'fs'"), default="fs", nullable=False
    )
    # fs 模式：磁盘目录相对 KNOWLEDGE_ROOT 的路径（必填）
    # db 模式：覆盖磁盘的目标路径（可选）
    fs_path: Mapped[str | None] = mapped_column(String(1024))
    # 最后一次 fs↔db 模式切换 / 同步的时间戳
    sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # 软删除时间（非空 = 已在回收站）
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    nodes: Mapped[list["NodeModel"]] = relationship(
        back_populates="map", cascade="all, delete-orphan"
    )
    props: Mapped[list["PropModel"]] = relationship(
        back_populates="map", cascade="all, delete-orphan"
    )


class NodeModel(TimestampMixin, Base):
    """DB 真源模式下的脑图节点树。fs 模式下**不读写**此表。"""

    __tablename__ = "nodes"
    __table_args__ = (
        Index(
            "ux_nodes_root_name",
            "map_id",
            "name",
            unique=True,
            postgresql_where=text("parent_id IS NULL"),
        ),
        Index(
            "ux_nodes_child_name",
            "parent_id",
            "name",
            unique=True,
            postgresql_where=text("parent_id IS NOT NULL"),
        ),
        Index("ix_nodes_map", "map_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    map_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("maps.id", ondelete="CASCADE"),
        nullable=False,
    )
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("nodes.id", ondelete="CASCADE"),
    )
    name: Mapped[str] = mapped_column(String(30), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, server_default=text("0"), default=0, nullable=False)
    # 软删除时间（随所属地图一起标记）
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    map: Mapped[MapModel] = relationship(back_populates="nodes")


class PropModel(TimestampMixin, Base):
    """DB 真源模式下的属性/笔记。fs 模式下**不读写**此表。"""

    __tablename__ = "props"
    __table_args__ = (Index("ix_props_map_node", "map_id", "node_id"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    map_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("maps.id", ondelete="CASCADE"),
        nullable=False,
    )
    node_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("nodes.id", ondelete="CASCADE"),
    )
    label: Mapped[str] = mapped_column(String(30), nullable=False)
    note_content: Mapped[str] = mapped_column(Text, server_default=text("''"), default="", nullable=False)
    note_tags: Mapped[list] = mapped_column(
        JSONB, server_default=text("'[]'::jsonb"), default=list, nullable=False
    )
    note_remark: Mapped[str] = mapped_column(
        String(60), server_default=text("''"), default="", nullable=False
    )
    doc: Mapped[bool] = mapped_column(
        Boolean, server_default=text("false"), default=False, nullable=False
    )
    doc_path: Mapped[str | None] = mapped_column(String(1024))
    # 软删除时间（随所属地图一起标记）
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    map: Mapped[MapModel] = relationship(back_populates="props")
