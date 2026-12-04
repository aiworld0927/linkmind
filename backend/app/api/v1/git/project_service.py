"""当前工程 Git 管理服务。

与 ``service.py`` 中「知识仓库注册表」不同，这里直接操作 LinkMind 工程目录：
- 优先检测 ``GIT_PROJECT_ROOT``；未配置时回退到仓库根目录（本地开发）。
- 当前目录不是仓库时，再检查上一级父目录。
- 所有写操作串行执行，避免并发 Git 命令互相干扰。
"""

from __future__ import annotations

import asyncio
from pathlib import Path

from app.api.v1.git.schemas import (
    GitCounts,
    GitDiffOut,
    GitFileStat,
    GitProjectActionOut,
    GitProjectDetectOut,
    GitProjectInitIn,
    GitProjectStatusOut,
    GitRemoteTestOut,
)
from app.api.v1.git.service import GitService
from app.core.config import settings
from app.core.exceptions import BadRequestError

# 工程仓库写操作串行化，避免 stage/commit/merge 并发冲突
_project_lock = asyncio.Lock()

DEFAULT_GITIGNORE = """# LinkMind
node_modules/
dist/
build/
.env
.env.*
*.log
__pycache__/
*.pyc
.pytest_cache/
.DS_Store
"""


def project_root() -> Path:
    """工程根目录：优先使用配置，缺失时回退到本仓库根目录。"""
    configured = Path(settings.GIT_PROJECT_ROOT).expanduser()
    if configured.is_dir():
        return configured.resolve()

    current = Path(__file__).resolve()
    for parent in current.parents:
        if (parent / "frontend").is_dir() and (parent / "backend").is_dir():
            return parent
    # 兜底：backend/app/api/v1/git -> 仓库根
    return current.parents[5]


def parent_root() -> Path:
    """父级检测目录：允许通过 GIT_PROJECT_PARENT_ROOT 覆盖。"""
    configured = (settings.GIT_PROJECT_PARENT_ROOT or "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    return project_root().parent


def _is_exact_repo(path: Path) -> bool:
    """判断目录本身是否为 Git worktree 根（而不是位于某个仓库内部）。"""
    if not path.is_dir():
        return False
    return GitService(path).toplevel() == str(path.resolve())


def detect_sync() -> GitProjectDetectOut:
    project = project_root()
    parent = parent_root()
    project_is_repo = _is_exact_repo(project)
    parent_is_repo = False if parent == project else _is_exact_repo(parent)

    if project_is_repo:
        mode = "project"
        root: Path | None = project
    elif parent_is_repo:
        mode = "parent"
        root = parent
    else:
        mode = "unmanaged"
        root = None

    return GitProjectDetectOut(
        project_path=str(project),
        parent_path=str(parent),
        project_is_repo=project_is_repo,
        parent_is_repo=parent_is_repo,
        repo_root=str(root) if root else None,
        managed=root is not None,
        mode=mode,
    )


def _service() -> tuple[GitService, GitProjectDetectOut]:
    detected = detect_sync()
    if not detected.managed or not detected.repo_root:
        raise BadRequestError("当前工程尚未纳入 Git 管理")
    return GitService(Path(detected.repo_root)), detected


def _snapshot_sync() -> GitProjectStatusOut:
    detected = detect_sync()
    if not detected.managed or not detected.repo_root:
        return GitProjectStatusOut(detect=detected)

    service = GitService(Path(detected.repo_root))
    status = service.status()
    local, remote = service.branches()
    numstat = service.numstat()

    counts = GitCounts(
        total=len(status.files),
        staged=sum(1 for item in status.files if item.staged and not item.conflict),
        unstaged=sum(
            1
            for item in status.files
            if not item.staged and not item.conflict and item.state != "untracked"
        ),
        untracked=sum(1 for item in status.files if item.state == "untracked"),
        conflict=sum(1 for item in status.files if item.conflict),
    )

    file_stats: dict[str, GitFileStat] = {}
    for item in status.files:
        if item.conflict:
            file_stats[item.path] = GitFileStat()
            continue
        if item.state == "untracked":
            lines = service._read_working(item.path).splitlines()  # noqa: SLF001
            file_stats[item.path] = GitFileStat(additions=len(lines))
            continue
        additions, deletions = numstat.get(item.path, (0, 0))
        file_stats[item.path] = GitFileStat(additions=additions, deletions=deletions)

    return GitProjectStatusOut(
        detect=detected,
        branch=status.branch,
        upstream=status.upstream,
        ahead=status.ahead,
        behind=status.behind,
        remote=service.remote_url(),
        merging=status.merging,
        files=status.files,
        conflicts=service.conflicts(),
        counts=counts,
        branches={"local": local, "remote": remote},
        log=service.log_all(),
        file_stats=file_stats,
        graph=service.graph_text(),
    )


async def _mutate(action, *args, **kwargs) -> GitProjectActionOut:
    """串行执行写操作，并返回最新快照。"""
    async with _project_lock:
        message = await asyncio.to_thread(action, *args, **kwargs)
        status = await asyncio.to_thread(_snapshot_sync)
    return GitProjectActionOut(message=message, status=status)


class ProjectGitService:
    """工程 Git 工作台异步门面（同步 Git 命令放线程池执行）。"""

    @staticmethod
    async def detect() -> GitProjectDetectOut:
        return await asyncio.to_thread(detect_sync)

    @staticmethod
    async def status() -> GitProjectStatusOut:
        return await asyncio.to_thread(_snapshot_sync)

    @staticmethod
    async def init(payload: GitProjectInitIn) -> GitProjectActionOut:
        def run() -> str:
            service = GitService(project_root())
            created = service.init_project(
                default_branch=payload.default_branch,
                initial_commit=payload.initial_commit,
                gitignore_text=DEFAULT_GITIGNORE if payload.create_gitignore else None,
            )
            if payload.remote_url:
                service.set_remote(payload.remote_url)
            return "仓库初始化完成" if created else "当前目录已是 Git 仓库"

        return await _mutate(run)

    @staticmethod
    async def set_remote(url: str) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.set_remote, url)

    @staticmethod
    async def test_remote() -> GitRemoteTestOut:
        service, _ = _service()

        def run() -> GitRemoteTestOut:
            ok, message, heads = service.test_remote()
            return GitRemoteTestOut(ok=ok, message=message, heads=heads)

        return await asyncio.to_thread(run)

    @staticmethod
    async def stage(paths: list[str]) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.stage, paths)

    @staticmethod
    async def unstage(paths: list[str]) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.unstage, paths)

    @staticmethod
    async def commit(message: str, paths: list[str] | None, all_changes: bool) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.commit, message, paths, all_changes)

    @staticmethod
    async def fetch() -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.fetch)

    @staticmethod
    async def pull() -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.pull)

    @staticmethod
    async def push() -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.push)

    @staticmethod
    async def create_branch(name: str, base: str | None) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.create_branch, name, base)

    @staticmethod
    async def switch_branch(name: str) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.switch_branch, name)

    @staticmethod
    async def delete_branch(name: str) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.delete_branch, name)

    @staticmethod
    async def merge_branch(name: str) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.merge_branch, name)

    @staticmethod
    async def resolve_conflict(path: str, strategy: str, content: str | None) -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.resolve_conflict, path, strategy, content)

    @staticmethod
    async def continue_merge() -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.continue_merge)

    @staticmethod
    async def abort_merge() -> GitProjectActionOut:
        service, _ = _service()
        return await _mutate(service.abort_merge)

    @staticmethod
    async def diff(path: str, staged: bool = False) -> GitDiffOut:
        service, _ = _service()
        return await asyncio.to_thread(service.diff, path, staged)
