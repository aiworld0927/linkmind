"""知识库目录扫描业务逻辑。

fs 模式（磁盘真源）下的所有目录/文件操作统一在这里做，保证：
  - 所有路径都经 _abs 解析：相对路径落在 KNOWLEDGE_ROOT 下，绝对路径（例如
    导入弹窗选择了其他服务器目录）原样使用；
  - 配置 FS_BROWSE_ROOTS 时，_guard 会拦截白名单之外的路径；
  - 所有磁盘 IO 用 asyncio.to_thread 放进线程池（不阻塞事件循环）。

备份函数 backup_db_to_json / backup_fs_tree 供 mindmap/service/maps.py 的
C-16 覆盖磁盘（db→fs）和 C-17 同步到 DB（fs→db）在切换前落一份可恢复副本。
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

from app.api.v1.fs.schemas import (
    DocContentOut,
    FsDirEntryOut,
    FsDirListingOut,
    FsTreeNodeOut,
    FsTreeNodePropOut,
)
from app.core.config import settings
from app.core.exceptions import BadRequestError, ForbiddenError, NotFoundError

MAX_DEPTH = 20
MAX_MD_BYTES = 256 * 1024
MAX_DOC_BYTES = 10 * 1024 * 1024
SKIP_DIRS = {"node_modules", "__pycache__", ".git", ".venv", "dist", "build"}
MAX_IMPORT_MD = 500  # 默认最大导入 md 数，超过提示用户强制（?force=1）


def _root() -> Path:
    root = Path(settings.KNOWLEDGE_ROOT).expanduser().resolve()
    if not root.is_dir():
        raise NotFoundError(f"知识库根目录不存在: {settings.KNOWLEDGE_ROOT}")
    return root


def _browse_roots() -> list[Path]:
    """允许访问的根目录集合：KNOWLEDGE_ROOT + 配置的 FS_BROWSE_ROOTS。

    FS_BROWSE_ROOTS 为空表示不额外限制（允许任意绝对路径），由部署方自行决定
    是否通过 volume 挂载把宿主机目录暴露给容器。
    """
    roots: list[Path] = []
    try:
        roots.append(_root())
    except NotFoundError:
        pass
    for raw in (getattr(settings, "FS_BROWSE_ROOTS", "") or "").split(","):
        item = raw.strip()
        if not item:
            continue
        candidate = Path(item).expanduser()
        if candidate.is_dir():
            roots.append(candidate.resolve())
    return roots


def _guard(target: Path) -> None:
    """安全护栏：配置了 FS_BROWSE_ROOTS 时，target 必须落在白名单目录内。"""
    if not (getattr(settings, "FS_BROWSE_ROOTS", "") or "").strip():
        return
    for root in _browse_roots():
        if target == root or root in target.parents:
            return
    raise ForbiddenError(
        "路径不在允许浏览的根目录内（可通过 FS_BROWSE_ROOTS 配置白名单）"
    )


def _abs(path: str) -> Path:
    """把「相对 KNOWLEDGE_ROOT 的路径」或「服务器绝对路径」统一解析成绝对 Path。

    - 空串 / 相对路径 → KNOWLEDGE_ROOT 下，且不允许用 `..` 跳出根目录（403）；
    - 绝对路径 → 原样（例如导入弹窗选择了 KNOWLEDGE_ROOT 之外的其他目录），
      越界限制由 _guard 按 FS_BROWSE_ROOTS 判断。

    注意：这里只做路径解析与相对路径越界校验；白名单校验由 _guard 完成。
    """
    raw = (path or "").strip()
    p = Path(raw).expanduser()
    if p.is_absolute():
        return p.resolve()
    root = _root()
    target = (root / raw).resolve()
    if target != root and root not in target.parents:
        raise ForbiddenError("相对路径不允许跳出知识库根目录")
    return target


def _resolve(relative: str) -> Path:
    target = _abs(relative)
    _guard(target)
    if not target.is_dir():
        raise NotFoundError("目录不存在")
    return target


def _resolve_file(relative: str) -> Path:
    target = _abs(relative)
    _guard(target)
    if not target.is_file():
        raise NotFoundError("文档不存在")
    return target


def _relative(path: Path, root: Path) -> str:
    """相对 root 的 posix 路径；若 path 不在 root 下（例如外部目录导入），返回绝对路径。

    fs 模式下节点 id 由该返回值做 base64url 编码，因此外部目录会自动得到
    绝对路径形式的 id，后续节点/属性/笔记操作用 _abs 解析仍然可用。
    """
    if path == root:
        return ""
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return path.as_posix()



def _visible_dirs(directory: Path) -> list[Path]:
    try:
        entries = sorted(directory.iterdir(), key=lambda item: item.name.lower())
    except OSError:
        return []
    return [
        item
        for item in entries
        if item.is_dir()
        and not item.is_symlink()
        and not item.name.startswith(".")
        and item.name not in SKIP_DIRS
    ]


def _md_files(directory: Path) -> list[Path]:
    try:
        entries = sorted(directory.iterdir(), key=lambda item: item.name.lower())
    except OSError:
        return []
    return [
        item
        for item in entries
        if item.is_file() and not item.is_symlink() and item.suffix.lower() == ".md"
    ]


# ------------------------------------------------------------------ B-1
async def list_dirs(path: str, root: str | None = None) -> FsDirListingOut:
    """列出子目录（路径浏览 + 导入弹窗用）。

    root 为空 → 浏览 KNOWLEDGE_ROOT；root 为绝对路径 → 以该目录作为浏览根
    （导入弹窗可据此选择 KNOWLEDGE_ROOT 之外的目录）。返回的 path/parent/dirs[].path
    都是相对 root 的路径，root 字段回传绝对路径供前端拼接导入参数。
    """

    def _work() -> FsDirListingOut:
        if root and str(root).strip():
            browse_root = Path(str(root).strip()).expanduser().resolve()
        else:
            browse_root = _root()
        _guard(browse_root)
        if not browse_root.is_dir():
            raise NotFoundError(f"根目录不存在: {browse_root}")

        base = (browse_root / (path or "")).resolve()
        if base != browse_root and browse_root not in base.parents:
            raise ForbiddenError("仅允许访问选定根目录内的路径")
        if not base.is_dir():
            raise NotFoundError("目录不存在")

        dirs = [
            FsDirEntryOut(
                name=child.name,
                path=_relative(child, browse_root),
                has_children=bool(_visible_dirs(child)),
                md_count=len(_md_files(child)),
            )
            for child in _visible_dirs(base)
        ]
        return FsDirListingOut(
            root_name=browse_root.name,
            root=str(browse_root),
            path=_relative(base, browse_root),
            name=base.name,
            parent=None if base == browse_root else _relative(base.parent, browse_root),
            dirs=dirs,
            md_count=len(_md_files(base)),
        )

    return await asyncio.to_thread(_work)


# ------------------------------------------------------------------ B-2
def _scan(directory: Path, root: Path, depth: int) -> FsTreeNodeOut:
    props: list[FsTreeNodePropOut] = []
    for md_file in _md_files(directory):
        raw_len = 0
        content = ""
        truncated = False
        try:
            raw = md_file.read_bytes()
            raw_len = len(raw)
            data = raw[:MAX_MD_BYTES]
            truncated = raw_len > MAX_MD_BYTES
            content = data.decode("utf-8", errors="replace")
        except OSError:
            content = ""
        props.append(
            FsTreeNodePropOut(
                label=md_file.stem,
                content=content,
                path=_relative(md_file, root),
                doc=True,
                truncated=truncated,
                content_length=raw_len,
            )
        )
    children: list[FsTreeNodeOut] | None = None
    if depth < MAX_DEPTH:
        children = [_scan(child, root, depth + 1) for child in _visible_dirs(directory)]
    return FsTreeNodeOut(
        name=directory.name,
        path=_relative(directory, root),
        props=props,
        children=children,
    )


async def directory_tree(path: str) -> FsTreeNodeOut:
    """扫描目录生成知识树（递归）。fs 模式下脑图直接用它构造节点。"""

    def _work() -> FsTreeNodeOut:
        root = _root()
        base = _resolve(path)
        return _scan(base, root, 0)

    return await asyncio.to_thread(_work)


# ------------------------------------------------------------------ F-3
async def doc_content(path: str) -> DocContentOut:
    """读取文档全文（笔记页打开 md 属性正文用）。"""

    def _work() -> DocContentOut:
        target = _resolve_file(path)
        data = target.read_bytes()[:MAX_DOC_BYTES]
        return DocContentOut(
            path=_relative(target, _root()),
            name=target.name,
            content=data.decode("utf-8", errors="replace"),
        )

    return await asyncio.to_thread(_work)


# ------------------------------------------------------------------ PUT /docs/write（新增）
async def write_doc_content(path: str, content: str) -> None:
    """覆盖写 md 文档（fs 模式笔记保存）。"""

    def _work() -> None:
        target = _resolve_file(path)
        target.write_text(content, encoding="utf-8")

    await asyncio.to_thread(_work)


# ------------------------------------------------------------------ 目录操作（fs 模式节点 CRUD 用）
async def mkdir(relative_path: str) -> None:
    """创建子目录（fs 模式新增子节点）。

    支持相对 KNOWLEDGE_ROOT 的路径，也支持导入外部目录后产生的绝对路径。
    """

    def _work() -> None:
        target = _abs(relative_path)
        _guard(target)
        if target.exists():
            raise BadRequestError("目录已存在")
        target.mkdir(parents=True, exist_ok=False)

    await asyncio.to_thread(_work)


async def mvdir(old_relative: str, new_relative: str) -> None:
    """重命名目录（fs 模式改节点名）。"""

    def _work() -> None:
        old = _abs(old_relative)
        new = _abs(new_relative)
        _guard(old)
        _guard(new)
        if not old.is_dir():
            raise NotFoundError("目录不存在")
        if new.exists():
            raise BadRequestError("目标位置已存在同名目录")
        old.rename(new)

    await asyncio.to_thread(_work)


async def rmdir(relative_path: str) -> None:
    """递归删除目录（fs 模式删除节点）。"""

    def _work() -> None:
        target = _abs(relative_path)
        _guard(target)
        if not target.is_dir():
            raise NotFoundError("目录不存在")
        if target.parent == target:
            raise BadRequestError("禁止删除文件系统根目录")
        if target in _browse_roots():
            raise BadRequestError("禁止删除浏览根目录")
        shutil.rmtree(target)

    await asyncio.to_thread(_work)


async def touch_md(relative_path: str) -> None:
    """创建空 md 文件（fs 模式新增属性）。"""

    def _work() -> None:
        target = _abs(relative_path)
        _guard(target)
        if target.exists():
            raise BadRequestError("文件已存在")
        if target.suffix.lower() != ".md":
            raise BadRequestError("fs 模式只支持 .md 文档属性")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("", encoding="utf-8")

    await asyncio.to_thread(_work)


async def rm_file(relative_path: str) -> None:
    """删除 md 文件（fs 模式删除属性）。"""

    def _work() -> None:
        target = _abs(relative_path)
        _guard(target)
        if not target.is_file():
            raise NotFoundError("文件不存在")
        if target.suffix.lower() != ".md":
            raise BadRequestError("fs 模式只支持删除 .md 文件")
        target.unlink()

    await asyncio.to_thread(_work)


async def mv_file(old_path: str, new_path: str) -> None:
    """重命名 md 文件（fs 模式属性改名）。"""

    def _work() -> None:
        old = _abs(old_path)
        new = _abs(new_path)
        _guard(old)
        _guard(new)
        if not old.is_file():
            raise NotFoundError("文件不存在")
        if new.exists():
            raise BadRequestError("目标位置已存在同名文件")
        old.rename(new)

    await asyncio.to_thread(_work)


# ------------------------------------------------------------------ md 总数（>500 检测用）
def count_md_in_tree(fs_node: FsTreeNodeOut) -> int:
    """fs.tree 结果汇总成 md 总数（>500 警告逻辑复用）。"""
    total = len(fs_node.props or [])
    for child in fs_node.children or []:
        total += count_md_in_tree(child)
    return total


# ------------------------------------------------------------------ 备份辅助函数（C-16/C-17 切换前置）
def _backup_dir() -> Path:
    """备份落盘目录：/app/backup/linkmind/{ts}/（容器内或本机根）。"""
    # 容器默认 workdir = /app；backup 在 /app/backup 下
    base = Path("/app/backup/linkmind").expanduser()
    base.mkdir(parents=True, exist_ok=True)
    return base


async def backup_fs_tree(fs_path: str, map_id: str, suffix: str) -> str:
    """磁盘备份 cp -r：用于 fs→db 切换前的回滚副本。

    返回备份目录的相对路径（方便日志 + 回滚指引）。
    """

    def _work() -> str:
        src = _abs(fs_path)
        _guard(src)
        backup_root = _backup_dir()
        ts = datetime.now().strftime("%Y%m%d-%H%M%S")
        dst = backup_root / f"{suffix}-{map_id}-{ts}"
        shutil.copytree(src, dst, symlinks=False, ignore_dangling_symlinks=True)
        return str(dst)

    return await asyncio.to_thread(_work)


async def backup_db_to_json(map_id: str, db_tree: Any) -> str:
    """DB 树 JSON 备份：用于 db→fs 切换前的回滚副本。"""

    def _work() -> str:
        backup_root = _backup_dir()
        ts = datetime.now().strftime("%Y%m%d-%H%M%S")
        dst = backup_root / f"overwrite-{map_id}-{ts}.json"
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(
            json.dumps({"map_id": map_id, "ts": ts, "tree": db_tree}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return str(dst)

    return await asyncio.to_thread(_work)


__all__ = [
    "list_dirs",
    "directory_tree",
    "doc_content",
    "write_doc_content",
    "mkdir",
    "mvdir",
    "rmdir",
    "touch_md",
    "rm_file",
    "mv_file",
    "count_md_in_tree",
    "backup_fs_tree",
    "backup_db_to_json",
    "MAX_IMPORT_MD",
    "BadRequestError",
]
