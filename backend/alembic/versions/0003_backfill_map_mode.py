"""补丁迁移：把“无磁盘目录的历史地图”回填为 DB 真源模式。

Revision ID: 0003_backfill_map_mode
Revises: 0002_maps_mode
Create Date: 2026-11-30

背景（问题复盘）：
  0002_maps_mode 给 maps 增加了 `mode` 列，server_default='fs'。但该列加列时，
  已存在的历史地图（创建于双模式之前，节点/属性全部在 nodes/props 表中）也
  被默认成了 'fs'，且它们的 `fs_path` 为 NULL。于是这些地图：
    1) 在列表里显示为 fs 模式；
    2) 打开脑图时会把“知识库根目录”当成地图目录扫描（语义错误）；
    3) 在按 fs 模式批处理时被误伤。

本迁移把 `mode='fs' AND fs_path IS NULL` 的行回填为 `mode='db'`：
  - fs 模式的定义就是“绑定一个磁盘目录”，fs_path 为空的行不可能是合法的 fs 地图；
  - 回填后这些历史地图恢复用 nodes/props 作为事实来源。

幂等：条件更新，可重复执行。
"""

from typing import Sequence, Union

from alembic import op

revision: str = "0003_backfill_map_mode"
down_revision: Union[str, None] = "0002_maps_mode"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE maps
           SET mode = 'db'
         WHERE mode = 'fs'
           AND (fs_path IS NULL OR btrim(fs_path) = '')
        """
    )


def downgrade() -> None:
    # 回填是不可逆的语义修正：无法区分“原本就是 db”与“被回填的 db”，
    # 因此 downgrade 不做任何数据变更（保持现状最安全）。
    pass
