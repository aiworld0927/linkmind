"""补丁迁移：maps 表新增 mode（fs 磁盘真源 / db DB 真源）、sync_at 字段。

Revision ID: 0002_maps_mode
Revises: 0001_baseline
Create Date: 2026-12-01

说明（docs/19_数据库设计.md §九 · 迁移）：
  - 0001_baseline 建立 5 张业务表；nodes/props 继续为 DB 真源模式服务，**不做任何修改**；
  - 本迁移只改 maps 表：
      * mode       fs | db，NOT NULL，DEFAULT 'fs'（新导入的地图默认磁盘真源）
      * sync_at    DATETIME(6)，最后一次 fs↔db 模式切换/同步的时间戳
  - CHECK 约束在 DB 层保护 mode 取值；fs 模式下 title = 目录名 的强约束由
    后端 C-7 在 import_map() 中校验，**不在 DB 层硬加**（避免跨环境差异）。
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision: str = "0002_maps_mode"
down_revision: Union[str, None] = "0001_baseline"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "maps",
        sa.Column(
            "mode",
            sa.String(length=8),
            server_default=sa.text("'fs'"),
            nullable=False,
        ),
    )
    op.add_column(
        "maps",
        sa.Column(
            "fs_path",
            sa.String(length=1024),
            nullable=True,
        ),
    )
    op.add_column(
        "maps",
        sa.Column(
            "sync_at",
            pg.TIMESTAMP(timezone=True),
            nullable=True,
        ),
    )
    op.create_check_constraint(
        "ck_maps_mode",
        "maps",
        sa.text("mode IN ('fs', 'db')"),
    )


def downgrade() -> None:
    op.drop_constraint("ck_maps_mode", "maps", type_="check")
    op.drop_column("maps", "sync_at")
    op.drop_column("maps", "fs_path")
    op.drop_column("maps", "mode")
