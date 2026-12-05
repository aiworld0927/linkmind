"""模块 C：知识地图路由（C-1～C-8）。"""

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.mindmap.schemas.maps import (
    MapCreateIn,
    MapExportOut,
    MapImportGitIn,
    MapImportIn,
    MapImportTextIn,
    MapOut,
    MapOutlineIn,
    MapSummaryOut,
    MapTrashOut,
    MapUpdateIn,
    TreeSaveIn,
)
from app.api.v1.mindmap.service import MapsService
from app.core.deps import Pagination, get_current_user, get_db
from app.core.pagination import Page
from app.core.response import ApiResponse, RemovedOut, ok

maps_router = APIRouter(prefix="/maps", tags=["Maps"])


def _service(session: AsyncSession) -> MapsService:
    return MapsService(session)


@maps_router.get("", response_model=ApiResponse[Page[MapSummaryOut]])
async def list_maps(
    keyword: str | None = Query(None, max_length=30, description="按地图名称模糊搜索"),
    pagination: Pagination = Depends(),
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-1 地图列表（分页 Page：{total, items}）。"""
    return ok(await _service(session).list_maps(keyword, pagination.page, pagination.page_size))


@maps_router.post("/import", response_model=ApiResponse[MapOut])
async def import_map(
    payload: MapImportIn,
    force: bool = Query(False, description="目录含 >500 个 md 时强制导入"),
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-7 地图导入落库。

    双模式（0002_maps_mode）：
      mode='fs'（默认）：只创建 maps 根注册（title=目录名, fs_path 必填），
                        不写 nodes/props；脑图打开时懒扫磁盘。
      mode='db'        ：扫目录全落 DB（或直接提交 TreeMap nodes 字段）。
    """
    return ok(await _service(session).import_map(payload, force=force), msg="导入成功")


@maps_router.post("/import-git", response_model=ApiResponse[MapOut])
async def import_git(
    payload: MapImportGitIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-23 从 Git 仓库地址克隆到知识库并注册为磁盘真源地图。"""
    return ok(await _service(session).import_git(payload), msg="导入成功")


@maps_router.get("/export", response_model=ApiResponse[MapExportOut])
async def export_maps(
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-8 地图导出（服务端聚合全部地图）。"""
    return ok(await _service(session).export_maps())


@maps_router.post("", response_model=ApiResponse[MapOut])
async def create_map(
    payload: MapCreateIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-2 创建地图。"""
    return ok(await _service(session).create_map(payload), msg="创建成功")


@maps_router.put("/{map_id}", response_model=ApiResponse[MapOut])
async def update_map(
    map_id: uuid.UUID,
    payload: MapUpdateIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-3 更新地图元信息（title/desc/repo）。"""
    return ok(await _service(session).update_map(map_id, payload), msg="更新成功")


@maps_router.delete("/{map_id}", response_model=ApiResponse[RemovedOut])
async def delete_map(
    map_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-4 删除地图 → 移入回收站（软删除，不物理清理）。

    执行顺序按数据源模式区分（详见 service.delete_map）：
      fs：同步到 DB真源 → 标记 DB 行无效 → 删除磁盘文件；
      db：删除磁盘文件 → 标记 DB 行无效。
    """
    msg = await _service(session).delete_map(map_id)
    return ok(RemovedOut(), msg=msg)


@maps_router.get("/trash", response_model=ApiResponse[list[MapTrashOut]])
async def list_trash(
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-20 回收站列表：返回已软删除的知识地图。"""
    return ok(await _service(session).list_trash())


@maps_router.delete("/{map_id}/purge", response_model=ApiResponse[RemovedOut])
async def purge_map(
    map_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-21 永久删除：物理清理回收站中的地图及其节点/文档数据。"""
    await _service(session).purge_map(map_id)
    return ok(RemovedOut(), msg="已永久删除")


@maps_router.post("/{map_id}/restore", response_model=ApiResponse[MapOut])
async def restore_map(
    map_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-22 回收站「取消删除」：恢复软删除标记。

    fs 模式下会把 DB 无效数据重新写回磁盘目录（删除时磁盘已被清理）；
    标题冲突时自动加后缀 `(2)`、`(3)`。
    """
    return ok(await _service(session).restore_map(map_id), msg="已恢复")


@maps_router.get("/{map_id}/tree", response_model=ApiResponse[MapOut])
async def get_tree(
    map_id: uuid.UUID,
    allow_deleted: bool = Query(False, description="允许读取回收站中的软删除地图（只读）"),
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-5 查询整棵地图树。

    `allow_deleted=true` 时允许读取回收站中的软删除地图：
      - fs：磁盘目录若已被删除则返回 `tree_unavailable`；
      - db：直接从已软删除的 nodes/props 重建整棵树。
    """
    return ok(await _service(session).get_tree(map_id, allow_deleted=allow_deleted))


@maps_router.put("/{map_id}/tree", response_model=ApiResponse[MapOut])
async def save_tree(
    map_id: uuid.UUID,
    payload: TreeSaveIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-6 整树批量保存（画布批量操作后的同步通道，仅 db 模式）。"""
    return ok(await _service(session).save_tree(map_id, payload), msg="保存成功")


@maps_router.put("/{map_id}/outline", response_model=ApiResponse[MapOut])
async def update_outline(
    map_id: uuid.UUID,
    payload: MapOutlineIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-19 TXT 大纲整体替换地图结构（仅 DB 真源地图）。

    与 C-18 导入使用同一套文本格式：第一行 = 知识地图名称（根节点），
    其余行按缩进构成节点树。保存后旧节点整树替换（含其属性）。
    磁盘真源（fs）地图返回 400，结构以磁盘目录为准。
    """
    return ok(await _service(session).update_outline(map_id, payload), msg="已保存")


@maps_router.post("/import-text", response_model=ApiResponse[MapOut])
async def import_text(
    payload: MapImportTextIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-18 TXT 大纲文本导入 → DB 真源知识地图。

    支持的文本格式（详见 service/text_import.py）：
      缩进大纲 / Markdown 列表 / Markdown 标题；平铺列表时首行作根节点。
    生成的节点与属性写入 nodes/props 表（mode='db'），
    区别于 C-7 目录导入的 fs 模式（只注册磁盘目录）。
    """
    return ok(await _service(session).import_text(payload), msg="导入成功")


@maps_router.post("/{map_id}/overwrite-fs", response_model=ApiResponse[MapOut])
async def overwrite_fs(
    map_id: uuid.UUID,
    confirm: bool = Query(False, description="强确认标志：覆盖磁盘是破坏性操作，需前端二次确认后传 true"),
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-16 DB 模式 → FS 模式：把 DB 树序列化写回磁盘并切换模式。

    流程（详见 docs/15 §C-16）：
      ① 备份 DB 树 JSON 到 /app/backup/linkmind/overwrite-*.json
      ② rmtree 清空 maps.fs_path 目录，按 DB 树重建目录/md 文件
      ③ UPDATE maps SET mode='fs', sync_at=now()（事务内），清理旧 DB 树
    磁盘写失败不回滚 DB（DB 保持 mode='db'），备份已落盘便于手动恢复。
    """
    return ok(
        await _service(session).overwrite_fs(map_id, confirm=confirm),
        msg="已覆盖磁盘并切换到 fs 模式",
    )


@maps_router.post("/{map_id}/sync-to-db", response_model=ApiResponse[MapOut])
async def sync_to_db(
    map_id: uuid.UUID,
    force: bool = Query(False, description="目录含 >500 个 md 时强制同步"),
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """C-17 FS 模式 → DB 模式：扫磁盘目录全落 DB 并切换模式。

    流程：
      ① 前置 md 数检查 + 磁盘副本备份到 /app/backup/linkmind/sync-*/
      ② 事务内 insert_tree + UPDATE maps SET mode='db', sync_at=now()
      ③ 清理磁盘上 DB 未登记的冗余 md 文件（失败不影响已切换状态）
    """
    return ok(
        await _service(session).sync_to_db(map_id, force=force),
        msg="已同步磁盘并切换到 db 模式",
    )
