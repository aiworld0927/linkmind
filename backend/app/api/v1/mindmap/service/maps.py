"""模块 F：文档内容编辑模式路由（F-1/F-2 + 新增 PUT /docs/write）。"""

import os
import re
import subprocess
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.fs.service import (
    MAX_IMPORT_MD,
    _abs,
    backup_db_to_json,
    backup_fs_tree,
    count_md_in_tree,
    directory_tree,
    doc_content,
    mkdir,
    mvdir,
    rmdir,
    rm_file,
    touch_md,
    write_doc_content,
)
from app.api.v1.mindmap.repository import MindmapRepository
from app.api.v1.mindmap.service.common import (
    build_map_out,
    clean_name,
    insert_prop,
    insert_tree,
    require_map,
    validate_tree_nodes,
)
from app.api.v1.mindmap.schemas.maps import (
    MapExportOut,
    MapImportGitIn,
    MapImportIn,
    MapOut,
    MapSummaryOut,
    MapTrashOut,
    TreeNodeIn,
    TreeNodePropIn,
)
from app.api.v1.mindmap.schemas.nodes import NodeCreateIn
from app.api.v1.mindmap.schemas.props import PropCreateIn, PropUpdateIn
from app.api.v1.mindmap.schemas.notes import NoteUpdateIn
from app.core.config import settings
from app.core.exceptions import BadRequestError, InternalError, NotFoundError


class MapsService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = MindmapRepository(session)

    # ========================================================= 通用工具

    async def _counts(self, include_deleted: bool = False) -> tuple[dict, dict]:
        import asyncio

        node_counts, prop_counts = await asyncio.gather(
            self.repo.node_counts(include_deleted=include_deleted),
            self.repo.prop_counts(include_deleted=include_deleted),
        )
        return node_counts, prop_counts

    async def _fs_node_count(self, fs_path: str) -> int:
        """fs 模式下按目录层级数统计节点数（用于 C-1 MapSummaryOut.node_count）。"""
        try:
            tree = await directory_tree(fs_path or "")
        except NotFoundError:
            return 0
        count = 1  # 根目录算一个
        for child in tree.children or []:
            count += self._fs_node_count_recursive(child)
        return count

    def _fs_node_count_recursive(self, node) -> int:
        count = 1
        for child in node.children or []:
            count += self._fs_node_count_recursive(child)
        return count

    async def _fs_prop_count(self, fs_path: str) -> int:
        """fs 模式下按目录里的 md 文件数统计属性数（用于 prop_count）。"""
        try:
            tree = await directory_tree(fs_path or "")
        except NotFoundError:
            return 0
        return count_md_in_tree(tree)

    async def _sync_title_from_fs(self, map_row) -> None:
        """检测 fs 模式下目录名是否漂移（外部手工改名），漂移则同步 title。"""
        if map_row.mode != "fs" or not map_row.fs_path:
            return
        try:
            tree = await directory_tree(map_row.fs_path)
        except NotFoundError:
            return
        if tree.name != map_row.title:
            await self.repo.update_map(
                map_row.id, title=tree.name, sync_at=self._now()
            )

    def _now(self):
        from datetime import datetime, timezone
        return datetime.now(timezone.utc)

    # ========================================================= C-1 地图列表

    async def list_maps(
        self, keyword: str | None, page: int, page_size: int
    ):
        from app.core.pagination import Page

        rows = await self.repo.list_maps(keyword.strip() if keyword else None)
        total = len(rows)
        node_counts_db, prop_counts_db = await self._counts()

        # fs 模式需要懒扫磁盘统计（不阻塞列表）——fs_path 丢失给 0
        import asyncio

        async def _fs_stats(r):
            if r.mode != "fs":
                return 0, 0
            # fs_path 为空 → 无磁盘目录可扫，直接 0（兼容历史数据，另见迁移 0003）
            if not (r.fs_path or "").strip():
                return 0, 0
            try:
                nc = await self._fs_node_count(r.fs_path)
                pc = await self._fs_prop_count(r.fs_path)
                return nc, pc
            except Exception:
                return 0, 0

        stats = await asyncio.gather(*[_fs_stats(r) for r in rows])

        items: list[MapSummaryOut] = []
        for row, (nc, pc) in zip(rows, stats):
            if row.mode == "db":
                nc = node_counts_db.get(row.id, 0)
                pc = prop_counts_db.get(row.id, 0)
            repo_ref = None
            if row.repo_id is not None:
                git_repo = await self.repo.get_git_repo(row.repo_id)
                repo_ref = (
                    {"id": str(row.repo_id), "name": git_repo.name}
                    if git_repo
                    else {"id": str(row.repo_id), "name": ""}
                )
            items.append(
                MapSummaryOut(
                    id=str(row.id),
                    title=row.title,
                    desc=row.desc,
                    node_count=nc,
                    prop_count=pc,
                    repo=repo_ref,
                    mode=row.mode,
                    fs_path=row.fs_path,
                )
            )
        offset = (page - 1) * page_size
        return Page(total=total, items=items[offset : offset + page_size])

    # ========================================================= C-2 创建 DB 模式地图

    async def create_map(self, payload) -> MapOut:
        """DB 模式新建地图（HomePage 「新建 DB 地图」按钮入口）。

        fs 模式地图请走 POST /maps/import（mode='fs'）。
        """
        title = clean_name(payload.title)
        if await self.repo.get_map_by_title(title):
            raise BadRequestError("地图名称已存在")
        row = await self.repo.create_map(
            title=title,
            desc=payload.desc or "",
            mode="db",
            fs_path=None,  # 纯 DB 模式地图没有强制 fs_path（覆盖磁盘前 C-16 会补绑定）
        )
        await self.session.commit()
        return await self.get_tree(row.id)

    # ========================================================= C-3 更新地图元信息

    async def update_map(self, map_id, payload) -> MapOut:
        map_row = await require_map(self.repo, map_id)

        if payload.title is not None:
            if map_row.mode == "fs":
                # fs 模式 title 强制 = 目录名（后端强校验）
                raise BadRequestError(
                    "fs 模式 title 由磁盘目录名决定，不可手动修改"
                )
            title = clean_name(payload.title)
            existing = await self.repo.get_map_by_title(title)
            if existing is not None and existing.id != map_row.id:
                raise BadRequestError("地图名称已存在")
            await self.repo.update_map(map_id, title=title)
        if payload.desc is not None:
            await self.repo.update_map(map_id, desc=payload.desc)
        if map_row.repo_id is None and getattr(payload, "repo", None) is not None:
            # 可选：绑定 Git 仓库（现有 repo_id 字段）
            git_repo = await self.repo.get_git_repo(payload.repo.id)
            if git_repo is None:
                raise NotFoundError("知识仓库不存在")
            await self.repo.update_map(map_id, repo_id=git_repo.id)

        await self.session.commit()
        return await self.get_tree(map_id)

    # ========================================================= C-4 删除地图

    async def delete_map(self, map_id) -> str:
        """删除地图（C-4）→ 移入回收站（软删除），返回提示文案。

        分模式顺序（产品要求）：
          fs（磁盘真源）：①先把磁盘结构同步到 DB真源 → ②把关联 DB 行标记无效
                         → ③最后删除磁盘目录与文件；
          db（DB真源）  ：①先删除绑定的磁盘目录与文件（如有）→ ②再把关联 DB 行标记无效。
        任何一步失败都会中止并保留可恢复数据；磁盘目录不存在视为已删除。
        """
        map_row = await require_map(self.repo, map_id)
        mode = map_row.mode or "fs"
        fs_path = (map_row.fs_path or "").strip()

        if mode == "fs":
            # ① 先同步到 DB真源（强制，避免文档数超限阻断删除）
            if fs_path:
                try:
                    await self.sync_to_db(map_id, force=True)
                except Exception as exc:  # 同步失败则不继续，保证磁盘仍有原件
                    raise InternalError(f"删除前同步到数据库失败：{exc}") from exc
            # ② 标记无效（地图 + nodes/props）
            await self.repo.soft_delete_map(map_id, self._now())
            await self.session.commit()
            # ③ 删除磁盘文件（失败仅提示，数据已在回收站）
            if fs_path:
                try:
                    await rmdir(fs_path)
                except NotFoundError:
                    pass
                except Exception as exc:
                    raise InternalError(
                        f"已移入回收站，但磁盘文件删除失败：{exc}"
                    ) from exc
            return "已同步到数据库并移入回收站，磁盘文件已删除"

        # db 模式：① 先删磁盘文件（其余异常直接抛出：DB 尚未标记，可重试）
        removed_disk = False
        if fs_path:
            try:
                await rmdir(fs_path)
                removed_disk = True
            except NotFoundError:
                pass
        # ② 再标记无效
        await self.repo.soft_delete_map(map_id, self._now())
        await self.session.commit()
        return (
            "磁盘文件已删除，数据库数据已移入回收站"
            if removed_disk
            else "数据库数据已移入回收站"
        )

    async def list_trash(self) -> list[MapTrashOut]:
        """回收站列表（C-20）：仅返回 deleted_at 非空的地图。"""
        rows = await self.repo.list_deleted_maps()
        node_counts, prop_counts = await self._counts(include_deleted=True)
        return [
            MapTrashOut(
                id=str(row.id),
                title=row.title,
                desc=row.desc,
                node_count=node_counts.get(row.id, 0),
                prop_count=prop_counts.get(row.id, 0),
                mode=row.mode,
                fs_path=row.fs_path,
                deleted_at=row.deleted_at,
            )
            for row in rows
        ]

    async def purge_map(self, map_id) -> None:
        """回收站「永久删除」：物理清理已软删除地图及其 nodes/props。"""
        map_row = await self.repo.get_map(map_id, include_deleted=True)
        if map_row is None:
            raise NotFoundError("知识地图不存在")
        if map_row.deleted_at is None:
            raise BadRequestError("该地图不在回收站中，请先删除再永久删除")
        await self.repo.hard_delete_map(map_id)
        await self.session.commit()

    async def restore_map(self, map_id) -> MapOut:
        """回收站「取消删除」：把 deleted_at 置回 NULL，并在需要时恢复磁盘目录。

        fs 地图删除时先同步到 DB 再删磁盘，回收站里保留的是 mode=db 但带 fs_path 的记录。
        恢复时按是否带 fs_path 区分（即是否原本绑定磁盘目录）：
          - 有 fs_path：把 DB 数据写回磁盘目录，mode 改回 fs，再置 deleted_at=NULL；
          - 无 fs_path、mode=db：纯 DB 地图，直接置 deleted_at=NULL。
        标题冲突（回收站期间有人创建了同名地图）时自动加后缀 ` (2)`、` (3)`。
        """
        map_row = await self.repo.get_map(map_id, include_deleted=True)
        if map_row is None:
            raise NotFoundError("知识地图不存在")
        if map_row.deleted_at is None:
            raise BadRequestError("该地图未被删除，无需恢复")

        mode = map_row.mode or "fs"
        fs_path = (map_row.fs_path or "").strip()

        # 有 fs_path 的记录（原本是磁盘地图，删除时被 sync 成了 db）：
        # 把 DB 树写回磁盘，mode 改回 fs。
        if fs_path:
            full = _abs(fs_path)
            full.mkdir(parents=True, exist_ok=True)
            # _rebuild_fs_from_map 是同步函数，放到线程池里执行避免阻塞事件循环
            import asyncio

            await asyncio.to_thread(
                self._rebuild_fs_from_map,
                full,
                await self.get_tree(map_id, allow_deleted=True),
            )
            if mode != "fs":
                await self.repo.update_map(map_id, mode="fs")

        # 标题冲突处理：若回收站期间有人创建了同名地图则自动加后缀
        existing = await self.repo.get_map_by_title(map_row.title)
        title = map_row.title
        if existing is not None and existing.id != map_id:
            base = re.sub(r"\s*\(\d+\)$", "", title)
            suffix = 2
            while True:
                candidate = f"{base} ({suffix})"
                if not await self.repo.get_map_by_title(candidate):
                    title = candidate
                    break
                suffix += 1
            await self.repo.update_map(map_id, title=title)

        await self.repo.restore_map(map_id)
        await self.session.commit()
        return await self.get_tree(map_id)

    # ========================================================= C-5 / C-6 脑图树读写

    async def get_tree(self, map_id, allow_deleted: bool = False) -> MapOut:
        """按 map.mode 分发：fs → 扫磁盘；db → 查 DB。

        allow_deleted=True 时允许读取回收站内的地图（给「打开脑图」使用）：
          - fs：磁盘目录若已被删除则返回 tree_unavailable，前端看到红 banner；
          - db：直接从已软删除的 nodes/props 重建整棵树。
        """
        map_row = await require_map(self.repo, map_id, include_deleted=allow_deleted)

        if map_row.mode == "fs":
            # 0) 安全护栏：fs 模式必须绑定磁盘目录。
            #    fs_path 为空说明是历史地图被默认值误标为 fs（见迁移 0003），
            #    此时绝不能回退去扫描 KNOWLEDGE_ROOT 根目录（会把整个知识库当成这张地图）。
            if not (map_row.fs_path or "").strip():
                return build_map_out(
                    map_row,
                    [],
                    [],
                    repo_name=None,
                    mode="fs",
                    fs_path=map_row.fs_path,
                    tree_unavailable=True,
                )

            # 1) 目录丢失检测
            try:
                fs_tree = await directory_tree(map_row.fs_path)
            except NotFoundError:
                # 目录不存在 → 返回特殊结构让前端展示红 banner
                return build_map_out(
                    map_row,
                    [],
                    [],
                    repo_name=None,
                    mode="fs",
                    fs_path=map_row.fs_path,
                    tree_unavailable=True,
                )

            # 2) 目录名漂移同步
            if fs_tree.name != map_row.title:
                await self.repo.update_map(map_row.id, title=fs_tree.name, sync_at=self._now())
                await self.session.commit()
                map_row.title = fs_tree.name

            # 3) fs 递归 → TreeNodeOut 列表（手工构造 MapOut，不走 build_map_out）
            #    根目录本身即脑图根节点（title 已同步为目录名），
            #    因此把根目录的 md 挂到 map.props、子目录挂到 map.nodes，
            #    不再额外生成一个与 ROOT 同名的子节点，避免根目录重复展示。
            root_out = _fs_dict_to_treenode_out(_fs_tree_to_treenode(fs_tree))
            children_out = root_out.children
            root_props = root_out.props

            repo_ref = None
            if map_row.repo_id is not None:
                from app.api.v1.mindmap.schemas.maps import RepoRefOut
                repo_ref = RepoRefOut(
                    id=str(map_row.repo_id),
                    name=(await self.repo.get_git_repo(map_row.repo_id)).name or "",
                ) if await self.repo.get_git_repo(map_row.repo_id) else RepoRefOut(
                    id=str(map_row.repo_id), name=""
                )

            from app.api.v1.mindmap.schemas.maps import MapOut
            return MapOut(
                id=str(map_row.id),
                title=map_row.title,
                desc=map_row.desc,
                # 根目录直属的 md 文档 = 脑图根节点的文档
                props=root_props,
                nodes=children_out,
                repo=repo_ref,
                mode="fs",
                fs_path=map_row.fs_path,
                tree_unavailable=False,
            )

        else:  # db
            nodes = await self.repo.list_nodes(map_row.id, include_deleted=allow_deleted)
            props = await self.repo.list_props(map_row.id, include_deleted=allow_deleted)
            repo_name = None
            if map_row.repo_id is not None:
                git_repo = await self.repo.get_git_repo(map_row.repo_id)
                repo_name = git_repo.name if git_repo else None
            return build_map_out(
                map_row, nodes, props, repo_name, mode="db", fs_path=map_row.fs_path
            )

    async def save_tree(self, map_id, payload) -> MapOut:
        """C-6 整树批量保存（仅 db 模式）。fs 模式下节点增删改直接操作磁盘。"""
        map_row = await require_map(self.repo, map_id)
        if map_row.mode == "fs":
            raise BadRequestError(
                "fs 模式不支持整树保存，请使用节点 CRUD 接口直接操作磁盘"
            )
        from app.api.v1.mindmap.service.common import validate_tree_nodes

        validate_tree_nodes(payload.nodes)
        await self.repo.delete_nodes_by_map(map_row.id)
        await insert_tree(
            self.repo,
            map_row.id,
            payload.nodes,
            used_node_ids=set(),
            used_prop_ids=set(),
        )
        await self.session.commit()
        return await self.get_tree(map_row.id)

    # ========================================================= C-7 导入地图

    async def import_map(
        self,
        payload: MapImportIn,
        force: bool = False,
        mode: str | None = None,
    ) -> MapOut:
        """创建地图。

        fs 模式：只写 maps 根注册（title=目录名, mode='fs', fs_path），
                 不写 nodes/props；脑图打开时懒扫磁盘。
        db 模式：扫目录 → 全落 DB（现有 insert_tree/insert_prop 逻辑）。

        mode 取值优先：函数参数 > payload.mode（payload 字段用于前端传递）。
        """
        actual_mode = mode or payload.mode or "fs"
        # ---- fs 模式前置校验 ----
        if actual_mode == "fs":
            path = (payload.path or "").strip()
            if not path:
                raise BadRequestError(
                    "fs 模式必须提供 fs_path（相对 KNOWLEDGE_ROOT 的路径或服务器绝对路径）"
                )

            # 1) 先扫一次 md 总数，超阈值提示
            try:
                fs_tree = await directory_tree(path)
            except NotFoundError as exc:
                raise BadRequestError(f"目录不存在：{exc}") from exc

            md_total = count_md_in_tree(fs_tree)
            if md_total > MAX_IMPORT_MD and not force:
                raise BadRequestError(
                    f"目录含 {md_total} 个 md 文件，建议拆分或传 ?force=1 强制导入"
                )

            # 2) title 强制 = 磁盘目录名（后端强校验）
            from pathlib import Path as _P

            expected_title = (_P(path).name or fs_tree.name)[:30]
            if not expected_title:
                raise BadRequestError("不能把文件系统根目录注册为知识地图")
            user_title = (payload.title or "").strip()[:30]
            if user_title and user_title != expected_title:
                raise BadRequestError(
                    f"fs 模式 title 必须等于磁盘目录名 '{expected_title}'（当前 '{user_title}'）"
                )
            final_title = expected_title

            # 3) 重名检测（目录已注册为地图 = 不可重复导入）
            existing = await self.repo.get_map_by_title(final_title)
            if existing:
                raise BadRequestError(
                    f"目录已注册为知识地图 '{final_title}'，无法重复导入。如需重新注册，请先删除旧地图。"
                )

            # 4) 写 maps 根注册（不写 nodes/props！）
            map_row = await self.repo.create_map(
                title=final_title,
                desc=payload.desc or "",
                mode="fs",
                fs_path=path,
            )
            await self.session.commit()
            return await self.get_tree(map_row.id)

        # ---- db 模式（现有逻辑，落 DB 树）----
        repo_row = None
        if payload.repo_id is not None:
            repo_row = await self.repo.get_git_repo(payload.repo_id)
            if repo_row is None:
                raise NotFoundError("知识仓库不存在")

        root_props: list = []
        if payload.nodes is not None:
            title = clean_name(payload.title or "")[:30]
            tree_nodes = payload.nodes
        else:
            fs_tree = await directory_tree(payload.path or "")
            # 根目录名 = 地图根节点：根目录直属 md 挂地图根级，子目录作为一级节点
            root_in = _tree_node_from_fs(fs_tree)
            tree_nodes = root_in.children
            root_props = root_in.props
            from pathlib import Path as _P

            title = (
                clean_name(payload.title or "")
                or _P(payload.path or "").name
                or (repo_row.name if repo_row else "导入地图")
            )[:30]

        if await self.repo.get_map_by_title(title):
            raise BadRequestError("已存在同名地图，不能重复导入")

        map_row = await self.repo.create_map(
            title=title,
            desc=payload.desc or "",
            mode="db",
            fs_path=payload.path or None,
            repo_id=payload.repo_id,
        )
        used_prop_ids: set = set()
        for prop in root_props:
            await insert_prop(self.repo, map_row.id, None, prop, used_prop_ids)
        await insert_tree(
            self.repo, map_row.id, tree_nodes, set(), used_prop_ids=used_prop_ids
        )
        await self.session.commit()
        return await self.get_tree(map_row.id)

    # ========================================================= C-23 Git 仓库导入

    @staticmethod
    def _repo_name_from_url(url: str) -> str:
        cleaned = url.strip().rstrip("/")
        if cleaned.endswith(".git"):
            cleaned = cleaned[:-4]
        return re.split(r"[/:]", cleaned)[-1] or "导入仓库"

    @staticmethod
    def _friendly_clone_error(raw: str) -> str:
        """把 git clone 的英文错误转成可读的提示，并保留关键原始输出。"""
        if not raw:
            return "克隆失败"
        lowered = raw.lower()
        tail = "\n".join(raw.splitlines()[-6:])[:600]
        if "bad owner or permissions" in lowered:
            hint = "SSH 配置属主/权限不合法，OpenSSH 拒绝读取 ~/.ssh/config，请检查容器内 /root/.ssh"
        if any(
            k in lowered
            for k in ("permission denied", "authentication failed", "could not read username")
        ):
            hint = (
                "仓库认证失败：请确认 SSH 免密已配置（宿主机 ~/.ssh 映射到容器 /root/.ssh），"
                "或使用带 Token 的 https 地址"
            )
        elif any(
            k in lowered
            for k in (
                "could not resolve host",
                "connection refused",
                "connection timed out",
                "operation timed out",
                "failed to connect",
            )
        ):
            hint = "无法连接仓库服务器，请检查网络与仓库地址"
        elif any(
            k in lowered
            for k in (
                "repository not found",
                "could not read from remote repository",
                "and the repository exists",
                "not found",
            )
        ):
            hint = "仓库不存在或没有访问权限，请检查仓库地址与凭据"
        else:
            hint = "克隆失败"
        return f"{hint}。原始错误：{tail}"

    async def import_git(self, payload: MapImportGitIn) -> MapOut:
        """从 Git 地址克隆到 KNOWLEDGE_ROOT 并注册为磁盘真源地图。"""
        url = (payload.url or "").strip()
        if not url:
            raise BadRequestError("请填写 Git 仓库地址")
        if url.startswith("-") or not re.match(r"^(https?://|ssh://|git://|git@)", url):
            raise BadRequestError("仅支持 http(s) / ssh / git 协议的仓库地址")

        # SSH 克隆必须有免密私钥，否则 ssh 交互式等待密码/主机确认，最终表现为超时
        is_ssh = url.startswith(("git@", "ssh://"))
        if is_ssh:
            ssh_dir = Path.home() / ".ssh"
            has_key = (
                any(
                    p.is_file() and not p.name.endswith(".pub")
                    for p in ssh_dir.glob("id_*")
                )
                if ssh_dir.is_dir()
                else False
            )
            if not has_key and not os.environ.get("SSH_AUTH_SOCK"):
                raise BadRequestError(
                    "未配置 SSH 免密认证：请把宿主机 ~/.ssh 映射到容器 /root/.ssh"
                    "（含私钥、config、known_hosts），或改用带 Token 的 https 地址"
                )

        base_name = (payload.name or "").strip() or self._repo_name_from_url(url)
        name = self._sanitize_fs_name(base_name)[:30]
        if name in (".", ".."):
            raise BadRequestError("目录名不合法")
        if await self.repo.get_map_by_title(name):
            raise BadRequestError("已存在同名地图")

        full = _abs(name)
        if full.exists():
            raise BadRequestError(f"目标目录已存在：{name}")

        branch = (payload.branch or "").strip()
        if branch.startswith("-"):
            raise BadRequestError("分支名不合法")

        cmd = ["git", "clone", "--depth", "1"]
        if branch:
            cmd += ["--branch", branch]
        cmd += ["--", url, str(full)]

        env = os.environ.copy()
        env["GIT_TERMINAL_PROMPT"] = "0"
        if is_ssh:
            # 禁止交互式提问；新主机指纹自动写入 known_hosts，避免卡在确认环节
            env["GIT_SSH_COMMAND"] = "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new"
        try:
            result = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                errors="replace",
                timeout=settings.GIT_OPERATION_TIMEOUT,
                env=env,
                shell=False,
            )
        except subprocess.TimeoutExpired as exc:
            import shutil as _shutil

            _shutil.rmtree(full, ignore_errors=True)
            raise BadRequestError(
                f"克隆超时（>{settings.GIT_OPERATION_TIMEOUT}s）"
            ) from exc
        except FileNotFoundError as exc:
            raise BadRequestError("服务器未安装 git") from exc

        if result.returncode != 0:
            import shutil as _shutil

            _shutil.rmtree(full, ignore_errors=True)
            raw = (result.stderr or result.stdout or "").strip()
            raise BadRequestError(self._friendly_clone_error(raw))

        try:
            map_row = await self.repo.create_map(
                title=name, desc=payload.desc or "", mode="fs", fs_path=name
            )
            await self.session.commit()
        except Exception:
            import shutil as _shutil

            _shutil.rmtree(full, ignore_errors=True)
            raise
        return await self.get_tree(map_row.id)

    # ========================================================= C-18 TXT 大纲导入

    async def import_text(self, payload) -> MapOut:
        """TXT 大纲文本 → DB 真源地图（导入按钮的第二条通道）。

        与目录导入（C-7）的区别：
          - 目录导入 fs 模式 = 注册磁盘目录（磁盘是事实来源）；
          - TXT 导入直接生成 nodes/props 落库，属于 DB 真源地图，
            后续可通过 C-16 覆盖到某个磁盘目录。
        """
        from app.api.v1.mindmap.service.text_import import parse_outline

        roots = parse_outline(payload.content)
        if not roots:
            raise BadRequestError("文本内容无法解析出任何节点，请检查缩进或列表格式")

        # 约定（与前端大纲编辑一致）：**第一行 = 知识地图名称**（根节点即地图名），
        # 因此第一行不落成子节点；其下级行作为地图的顶层节点。
        # 若解析出多个顶层节点，其余顶层节点与其子节点并列。
        head = roots[0]
        nodes = list(head.children) + list(roots[1:])

        title = clean_name(payload.title or head.name)[:30]
        if await self.repo.get_map_by_title(title):
            raise BadRequestError(f"已存在同名地图「{title}」，请修改名称后重试")

        validate_tree_nodes(nodes)
        map_row = await self.repo.create_map(
            title=title,
            desc=payload.desc or "",
            mode="db",
            fs_path=None,
        )
        await insert_tree(self.repo, map_row.id, nodes, set(), used_prop_ids=set())
        await self.session.commit()
        return await self.get_tree(map_row.id)

    # ========================================================= C-19 TXT 大纲编辑

    async def update_outline(self, map_id, payload) -> MapOut:
        """用 TXT 大纲整体替换 DB 真源地图的结构（与 C-18 导入同一套格式）。

        - 第一行 = 地图名称：若与当前名称不同，则同时重命名地图（或使用 payload.title 覆盖）；
        - fs 模式地图禁止使用（磁盘才是事实来源，请在磁盘上改目录/文件）。
        """
        from app.api.v1.mindmap.service.text_import import parse_outline

        map_row = await require_map(self.repo, map_id)
        if map_row.mode == "fs":
            raise BadRequestError(
                "磁盘真源地图的结构以磁盘目录为准，请在服务器上直接编辑目录/文件"
            )

        roots = parse_outline(payload.content)
        if not roots:
            raise BadRequestError("文本内容无法解析出任何节点，请检查缩进或列表格式")

        head = roots[0]
        nodes = list(head.children) + list(roots[1:])
        title = clean_name(payload.title or head.name)[:30]
        if title != map_row.title:
            existing = await self.repo.get_map_by_title(title)
            if existing is not None and existing.id != map_row.id:
                raise BadRequestError(f"已存在同名地图「{title}」")

        validate_tree_nodes(nodes)
        await self.repo.delete_nodes_by_map(map_row.id)
        await insert_tree(self.repo, map_row.id, nodes, set(), used_prop_ids=set())
        if title != map_row.title:
            await self.repo.update_map(map_id, title=title)
        await self.session.commit()
        return await self.get_tree(map_id)

    # ========================================================= C-8 导出
    async def export_maps(self) -> MapExportOut:
        rows = await self.repo.list_maps()
        maps = [await self.get_tree(r.id) for r in rows]
        return MapExportOut(maps=maps)

    # ========================================================= C-16 db → fs（覆盖磁盘）

    async def overwrite_fs(self, map_id, confirm: bool = False) -> MapOut:
        """DB 模式 → FS 模式。

        流程：①备份 DB JSON → ②清空旧磁盘目录内容（保留 .git）→ ③按 DB 树重建 →
             ④改 mode='fs' + sync_at（事务保护）。
        """
        map_row = await require_map(self.repo, map_id)
        if map_row.mode != "db":
            raise BadRequestError("已是 fs 模式，无需覆盖磁盘")

        # 强确认（二次弹窗触发 confirm=true）
        if not confirm:
            raise BadRequestError(
                "覆盖磁盘是破坏性操作，请通过前端二次确认后再次调用（confirm=true）"
            )

        # ---- ① 备份 DB JSON ----
        current_tree = await self.get_tree(map_id)
        backup_path = await backup_db_to_json(str(map_id), current_tree.model_dump())

        # ---- ①.5 目标目录 ----
        # 已绑定 fs_path 的 DB 地图（如曾从磁盘同步而来）继续写回原目录；
        # 未绑定的（如 TXT 大纲导入）在 KNOWLEDGE_ROOT（容器内即宿主 KNOWLEDGE_HOST_PATH）
        # 下按地图名新建目录，重名时自动追加 -2、-3。
        from app.api.v1.fs.service import _abs
        import shutil as _shutil

        target_path = (map_row.fs_path or "").strip()
        if not target_path:
            target_path = self._alloc_default_fs_path(map_row.title)
            final_title = Path(target_path).name[:30] or map_row.title
            await self.repo.update_map(map_id, fs_path=target_path, title=final_title)
            map_row.fs_path = target_path
            map_row.title = final_title

        # ---- ②③ 磁盘操作 ----
        full = _abs(target_path)
        try:
            if full.exists():
                # 覆盖磁盘时保留 .git，避免丢失仓库历史与远程配置；其余内容按 DB 树重建
                for child in full.iterdir():
                    if child.name == ".git":
                        continue
                    if child.is_dir() and not child.is_symlink():
                        _shutil.rmtree(child)
                    else:
                        child.unlink()
            full.mkdir(parents=True, exist_ok=True)
            self._rebuild_fs_from_map(full, current_tree)
        except Exception as disk_err:
            await self.session.rollback()
            raise InternalError(
                f"磁盘写失败：{disk_err}；DB 地图未改变。DB 备份已存 {backup_path}，可手动恢复。"
            ) from disk_err

        # ---- ④ 切换 DB mode（事务内） ----
        await self.repo.update_map(
            map_id, mode="fs", sync_at=self._now()
        )
        # 清理旧 DB 树（已切到 fs，nodes/props 不再用）
        await self.repo.purge_nodes_and_props(map_id)
        await self.session.commit()
        return await self.get_tree(map_id)

    @staticmethod
    def _sanitize_fs_name(name: str) -> str:
        """把地图/节点名转成安全的单层目录名（不含路径分隔符与控制字符）。"""
        base = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", (name or "").strip())
        base = base.strip(" .")
        return (base or "未命名")[:60]

    def _alloc_default_fs_path(self, title: str) -> str:
        """在 KNOWLEDGE_ROOT 下为 DB 地图分配未占用的相对目录名。"""
        from app.api.v1.fs.service import _abs

        base = self._sanitize_fs_name(title)
        candidate = base
        suffix = 2
        while True:
            try:
                exists = _abs(candidate).exists()
            except Exception:  # 路径解析失败（如越界）时换下一个候选
                exists = True
            if not exists:
                return candidate
            candidate = f"{base}-{suffix}"
            suffix += 1

    def _write_prop_md(self, parent_dir, prop: dict) -> None:
        """把一条属性（文档）写为 parent_dir 下的 md 文件。"""
        import os

        label = self._sanitize_fs_name(prop.get("label") or "")
        name = label if label.endswith(".md") else f"{label}.md"
        content = (prop.get("note_content") or "") or ((prop.get("note") or {}).get("c") or "")
        with open(os.path.join(str(parent_dir), name), "w", encoding="utf-8") as f:
            f.write(content or "")

    def _rebuild_fs_from_map(self, full_dir, map_tree) -> None:
        """DB MapOut → 磁盘目录 + md 文件（同步函数）。

        地图根节点 = full_dir 目录本身：地图级 props 写到根目录，
        nodes 递归写子目录与 md；不再额外生成与根同名的子目录。
        """
        data = map_tree.model_dump() if hasattr(map_tree, "model_dump") else map_tree
        for prop in data.get("props", []) or []:
            self._write_prop_md(full_dir, prop)
        for child in data.get("nodes", []) or []:
            self._rebuild_fs_node(full_dir, child)

    def _rebuild_fs_node(self, parent_dir, node_dict) -> None:
        import os

        child_dir = os.path.join(str(parent_dir), self._sanitize_fs_name(node_dict.get("name", "未命名")))
        os.makedirs(child_dir, exist_ok=True)
        for prop in node_dict.get("props", []) or []:
            self._write_prop_md(child_dir, prop)
        for sub in node_dict.get("children", []) or []:
            self._rebuild_fs_node(child_dir, sub)

    # ========================================================= C-17 fs → db（扫盘存 DB）

    async def sync_to_db(self, map_id, force: bool = False) -> MapOut:
        """FS 模式 → DB 模式。

        流程：①扫 fs.tree + md 数检查 + 磁盘副本备份 →
             ②事务内 insert_tree + 改 mode='db' + sync_at →
             ③清理磁盘上 DB 未登记的冗余 md 文件。
        """
        map_row = await require_map(self.repo, map_id)
        if map_row.mode != "fs":
            raise BadRequestError("已是 DB 模式")
        if not map_row.fs_path:
            raise BadRequestError("fs 模式地图未绑定 fs_path")

        # ---- ① 前置检查 + 磁盘备份 ----
        try:
            fs_tree = await directory_tree(map_row.fs_path)
        except NotFoundError as exc:
            raise BadRequestError(f"fs_path 指向的磁盘目录不存在：{exc}") from exc

        md_total = count_md_in_tree(fs_tree)
        if md_total > MAX_IMPORT_MD and not force:
            raise BadRequestError(
                f"目录含 {md_total} 个 md，建议拆分或传 ?force=1 强制同步"
            )

        # 磁盘副本备份（回滚用）
        backup_path = await backup_fs_tree(map_row.fs_path, str(map_id), "sync")

        # ---- ② 事务内落 DB ----
        # 根目录名即脑图根节点：根目录直属 md 挂地图根级，子目录作为一级节点。
        root_in = _tree_node_from_fs(fs_tree)
        used_prop_ids: set = set()
        try:
            # 覆盖语义：先清空历史节点/属性，避免残留在 DB 中
            await self.repo.purge_nodes_and_props(map_id)
            for prop in root_in.props:
                await insert_prop(self.repo, map_id, None, prop, used_prop_ids)
            await insert_tree(
                self.repo, map_id, root_in.children, set(), used_prop_ids=used_prop_ids
            )
            await self.repo.update_map(
                map_id, mode="db", title=fs_tree.name[:30], sync_at=self._now()
            )
            await self.session.commit()
        except Exception as db_err:
            await self.session.rollback()
            raise InternalError(
                f"DB 落库失败：{db_err}；地图仍为 fs 模式。磁盘备份已存 {backup_path}。"
            ) from db_err

        # ---- ③ 清理冗余磁盘 md（DB 落库成功后）----
        try:
            await self._prune_redundant_md_after_sync(map_id, fs_tree)
        except Exception as prune_err:
            # 清理失败不影响已切换成功，记日志 + 返回 warn
            import logging
            logging.getLogger(__name__).warning(
                "fs→db 切换成功，但磁盘冗余 md 清理失败：%s", prune_err
            )

        return await self.get_tree(map_id)

    async def _prune_redundant_md_after_sync(self, map_id, fs_tree) -> None:
        """fs→db 切换后，删除磁盘上未被 DB 登记的 md 文件。

        对比的是：
          DB 登记的 doc_path（来自 insert_tree 时 _tree_node_from_fs 里的 prop.path）
          vs  fs.tree 当前实际存在的 md 文件
        差集 = fs 有但 DB 没有 → 删掉（说明扫描过程中用户手改了磁盘）。
        实际实现简化：因为 insert_tree 用的就是这份 fs_tree，所以**不会有差集**；
        这里保留钩子用于未来 DB 落库后又被外部改盘的情况。
        当前直接跳过。
        """
        pass


# ========================================================= 模块级辅助

def _tree_node_from_fs(fs_node) -> TreeNodeIn:
    """fs/tree 结果 → TreeNodeIn（note_content = 空字符串，正文按需 F-3 读盘）。"""
    props: list[TreeNodePropIn] = []
    for p in fs_node.props or []:
        props.append(
            TreeNodePropIn(
                label=(p.label or "未命名")[:30],
                note=None,  # fs 模式下 note 不写 DB，正文由 F-3 读盘
                doc=True,
                path=p.path,
            )
        )
    return TreeNodeIn(
        name=(fs_node.name or "未命名")[:30],
        props=props,
        children=[_tree_node_from_fs(child) for child in fs_node.children or []],
    )


def _fs_tree_to_treenode(fs_node) -> dict:
    """fs.tree 递归结果 → dict（fs 模式下 get_tree 手工构造 MapOut 用）。

    id 通过 fsid.encode_fs_id 做 base64url 编码，避免相对路径中的 `/`
    破坏 REST 路径参数（详见 app/core/fsid.py）。
    """
    from app.core.constants import FS_DIR_PREFIX, FS_DOC_PREFIX
    from app.core.fsid import encode_fs_id

    props = []
    for p in fs_node.props or []:
        props.append({
            "id": encode_fs_id(FS_DOC_PREFIX, p.path),
            "label": (p.label or "未命名")[:30],
            "note_content": "",
            "note_tags": [],
            "note_remark": "",
            "doc": True,
            "doc_path": p.path,
        })
    children = [_fs_tree_to_treenode(c) for c in (fs_node.children or [])]
    return {
        "id": encode_fs_id(FS_DIR_PREFIX, fs_node.path),
        "name": (fs_node.name or "未命名")[:30],
        "props": props,
        "children": children,
    }


def _fs_dict_to_treenode_out(d: dict) -> "TreeNodeOut":
    """_fs_tree_to_treenode 生成的 dict → TreeNodeOut。"""
    from app.api.v1.mindmap.schemas.maps import (
        NotePayloadOut,
        TreeNodeOut as _TO,
        TreeNodePropOut as _PO,
    )
    props = [
        _PO(
            prop_id=p["id"],
            label=p["label"],
            note=NotePayloadOut(c=p["note_content"], t=p["note_tags"], r=p["note_remark"]),
            doc=p.get("doc", False),
            path=p.get("doc_path"),
        )
        for p in d["props"]
    ]
    children = [_fs_dict_to_treenode_out(c) for c in d["children"]]
    return _TO(id=d["id"], name=d["name"], props=props, children=children)
