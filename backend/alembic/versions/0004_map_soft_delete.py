"""地图软删除（回收站）。

Revision ID: 0004_map_soft_delete
Revises: 0003_backfill_map_mode
Create Date: 2026-12-02

背景：
  删除知识地图改为“移入回收站”：
    1) maps / nodes / props 增加 deleted_at（NULL = 有效数据）；
    2) 删除时只把关联行标记 deleted_at，不物理删除；
    3) 回收站中“永久删除”才物理清理。
  maps.title 原来是全局唯一约束，软删除后同名地图无法再次创建；
  因此改为“仅未删除行唯一”的部分唯一索引。

幂等说明：
  正常的 alembic 版本推进只执行一次；脚本本身不做额外幂等判断。
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision: str = "0004_map_soft_delete"
down_revision: Union[str, None] = "0003_backfill_map_mode"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TS = sa.DateTime(timezone=True).with_variant(pg.TIMESTAMP(timezone=True), "postgresql")


def upgrade() -> None:
    # 1) 软删除标记列
    op.add_column("maps", sa.Column("deleted_at", TS, nullable=True))
    op.add_column("nodes", sa.Column("deleted_at", TS, nullable=True))
    op.add_column("props", sa.Column("deleted_at", TS, nullable=True))

    # 2) 标题唯一约束 → 仅对未删除行唯一（回收站中的同名地图可与新地图并存）
    op.drop_constraint("uq_maps_title", "maps", type_="unique")
    op.create_index(
        "ux_maps_title_active",
        "maps",
        ["title"],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )

    # 3) 回收站列表查询用索引
    op.create_index("ix_maps_deleted_at", "maps", ["deleted_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_maps_deleted_at", table_name="maps")
    op.drop_index("ux_maps_title_active", table_name="maps")
    # 回滚前需保证无同名残留，否则唯一约束会失败
    op.create_unique_constraint("uq_maps_title", "maps", ["title"])
    op.drop_column("props", "deleted_at")
    op.drop_column("nodes", "deleted_at")
    op.drop_column("maps", "deleted_at")
