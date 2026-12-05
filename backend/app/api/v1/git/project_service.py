"""当前工程 Git 管理服务。

与 ``service.py`` 中「知识仓库注册表」不同，这里直接操作脑图对应的工程目录：
- 优先使用请求传入的 ``project``（当前脑图绑定的磁盘目录，相对知识库根目录或绝对路径）；
- 未指定时回退到 ``GIT_PROJECT_ROOT``；仍不存在时回退到仓库根目录（本地开发）。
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


def _resolve_project(raw: str | None) -> Path | None:
    """把当前脑图绑定的目录解析成绝对路径；空值返回 None。

    相对路径按 ``KNOWLEDGE_ROOT`` 解析，绝对路径（外部目录导入）原样使用。
    """
    if not raw or not raw.strip():
        return None
    candidate = Path(raw.strip()).expanduser()
    if not candidate.is_absolute():
        candidate = Path(settings.KNOWLEDGE_ROOT).expanduser() / candidate
    candidate = candidate.resolve()
    if not candidate.is_dir():
        raise BadRequestError(f"工程目录不存在: {candidate}")
    # Git 管理只允许操作知识库内的项目目录，避免通过参数初始化任意服务器目录
    knowledge = Path(settings.KNOWLEDGE_ROOT).expanduser().resolve()
    if candidate != knowledge and knowledge not in candidate.parents:
        raise BadRequestError("工程目录必须位于知识库根目录内")
    return candidate


def project_root(project: str | None = None) -> Path:
    """工程根目录：优先使用当前脑图目录，其次配置，最后回退到本仓库根目录。"""
    resolved = _resolve_project(project)
    if resolved is not None:
        return resolved

    configured = Path(settings.GIT_PROJECT_ROOT).expanduser()
    if configured.is_dir():
        return configured.resolve()

    current = Path(__file__).resolve()
    for parent in current.parents:
        if (parent / "frontend").is_dir() and (parent / "backend").is_dir():
            return parent
    knowledge = Path(settings.KNOWLEDGE_ROOT).expanduser()
    if knowledge.is_dir():
        return knowledge.resolve()
    # 兜底：backend/app/api/v1/git -> /app
    return current.parents[4]


def parent_root(project: Path | None = None) -> Path:
    """父级检测目录：允许通过 GIT_PROJECT_PARENT_ROOT 覆盖。"""
    configured = (settings.GIT_PROJECT_PARENT_ROOT or "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    return (project or project_root()).parent


def _is_exact_repo(path: Path) -> bool:
    """判断目录本身是否为 Git worktree 根（而不是位于某个仓库内部）。"""
    if not path.is_dir():
        return False
    return GitService(path).toplevel() == str(path.resolve())


def detect_sync(project: str | None = None) -> GitProjectDetectOut:
    project_dir = project_root(project)
    # 绑定到具体脑图目录时，父级就是该目录的上一级；否则沿用可配置的父级检测目录
    parent = project_dir.parent if (project and project.strip()) else parent_root(project_dir)
    project_is_repo = _is_exact_repo(project_dir)
    # 当前目录本身就是仓库时，无需再向上检索父级
    parent_is_repo = False
    if not project_is_repo and parent != project_dir:
        parent_is_repo = _is_exact_repo(parent)

    if project_is_repo:
        mode = "project"
        root: Path | None = project_dir
    elif parent_is_repo:
        mode = "parent"
        root = parent
    else:
        mode = "unmanaged"
        root = None

    return GitProjectDetectOut(
        project_path=str(project_dir),
        parent_path=str(parent),
        project_is_repo=project_is_repo,
        parent_is_repo=parent_is_repo,
        repo_root=str(root) if root else None,
        managed=root is not None,
        mode=mode,
    )


def _service(project: str | None = None) -> tuple[GitService, GitProjectDetectOut]:
    detected = detect_sync(project)
    if not detected.managed or not detected.repo_root:
        raise BadRequestError("当前工程尚未纳入 Git 管理")
    return GitService(Path(detected.repo_root)), detected


def _snapshot_sync(project: str | None = None) -> GitProjectStatusOut:
    detected = detect_sync(project)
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


async def _mutate(
    action, project: str | None = None, *args, **kwargs
) -> GitProjectActionOut:
    """串行执行写操作，并返回最新快照。"""
    async with _project_lock:
        message = await asyncio.to_thread(action, *args, **kwargs)
        status = await asyncio.to_thread(_snapshot_sync, project)
    return GitProjectActionOut(message=message, status=status)


class ProjectGitService:
    """工程 Git 工作台异步门面（同步 Git 命令放线程池执行）。"""

    @staticmethod
    async def detect(project: str | None = None) -> GitProjectDetectOut:
        return await asyncio.to_thread(detect_sync, project)

    @staticmethod
    async def status(project: str | None = None) -> GitProjectStatusOut:
        return await asyncio.to_thread(_snapshot_sync, project)

    @staticmethod
    async def init(payload: GitProjectInitIn, project: str | None = None) -> GitProjectActionOut:
        def run() -> str:
            service = GitService(project_root(project))
            created = service.init_project(
                default_branch=payload.default_branch,
                initial_commit=payload.initial_commit,
                gitignore_text=DEFAULT_GITIGNORE if payload.create_gitignore else None,
            )
            if payload.remote_url:
                service.set_remote(payload.remote_url)
            return "仓库初始化完成" if created else "当前目录已是 Git 仓库"

        return await _mutate(run, project)

    @staticmethod
    async def set_remote(url: str, project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.set_remote, project, url)

    @staticmethod
    async def test_remote(project: str | None = None) -> GitRemoteTestOut:
        service, _ = _service(project)

        def run() -> GitRemoteTestOut:
            ok, message, heads = service.test_remote()
            return GitRemoteTestOut(ok=ok, message=message, heads=heads)

        return await asyncio.to_thread(run)

    @staticmethod
    async def stage(paths: list[str], project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.stage, project, paths)

    @staticmethod
    async def unstage(paths: list[str], project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.unstage, project, paths)

    @staticmethod
    async def commit(
        message: str,
        paths: list[str] | None,
        all_changes: bool,
        project: str | None = None,
    ) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.commit, project, message, paths, all_changes)

    @staticmethod
    async def fetch(project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.fetch, project)

    @staticmethod
    async def pull(project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.pull, project)

    @staticmethod
    async def push(project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.push, project)

    @staticmethod
    async def create_branch(
        name: str,
        base: str | None,
        project: str | None = None,
        checkout: bool = True,
    ) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.create_branch, project, name, base, checkout)

    @staticmethod
    async def switch_branch(name: str, project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.switch_branch, project, name)

    @staticmethod
    async def delete_branch(name: str, project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.delete_branch, project, name)

    @staticmethod
    async def merge_branch(name: str, project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.merge_branch, project, name)

    @staticmethod
    async def resolve_conflict(
        path: str,
        strategy: str,
        content: str | None,
        project: str | None = None,
    ) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.resolve_conflict, project, path, strategy, content)

    @staticmethod
    async def continue_merge(project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.continue_merge, project)

    @staticmethod
    async def abort_merge(project: str | None = None) -> GitProjectActionOut:
        service, _ = _service(project)
        return await _mutate(service.abort_merge, project)

    @staticmethod
    async def diff(path: str, staged: bool = False, project: str | None = None) -> GitDiffOut:
        service, _ = _service(project)
        return await asyncio.to_thread(service.diff, path, staged)
