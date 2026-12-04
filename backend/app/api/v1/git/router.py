"""Git 管理 REST API（A-1～A-12，docs/15 模块 A）。

所有响应统一为 ``{code, msg, data}``；动作成功后返回最新仓库视图，
便于前端一次刷新状态、历史与审计。
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.git.schemas import (
    ConflictResolveIn,
    GitActionOut,
    GitBranchCreateIn,
    GitBranchRefIn,
    GitBranchesOut,
    GitCommitIn,
    GitCommitOut,
    GitDiffOut,
    GitProjectActionOut,
    GitProjectCommitIn,
    GitProjectDetectOut,
    GitProjectInitIn,
    GitProjectStatusOut,
    GitRemoteIn,
    GitRemoteOut,
    GitRemoteTestOut,
    GitRepoCreateIn,
    GitRepoListOut,
    GitRepoOut,
    GitStageIn,
)
from app.api.v1.git.project_service import ProjectGitService
from app.api.v1.git.service import GitRegistryService
from app.core.deps import Pagination, get_current_user, get_db
from app.core.pagination import Page
from app.core.response import ApiResponse, RemovedOut, ok

git_router = APIRouter(prefix="/git", tags=["Git"])


def _service(session: AsyncSession) -> GitRegistryService:
    return GitRegistryService(session)


@git_router.get("/repos", response_model=ApiResponse[GitRepoListOut])
async def list_repos(
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-1 列出知识仓库（data 为 {"repos": [...]} 包裹结构，保持前端兼容）。"""
    repos = await _service(session).list_repos()
    return ok(GitRepoListOut(repos=repos))


@git_router.post("/repos", response_model=ApiResponse[GitRepoOut])
async def create_repo(
    payload: GitRepoCreateIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-3 登记（创建）知识仓库。"""
    repo = await _service(session).create_repo(
        name=payload.name,
        fs_path=payload.fs_path,
        init=payload.init,
        remote_url=payload.remote_url,
    )
    return ok(repo, msg="仓库登记成功")


@git_router.get("/repos/{repo_id}", response_model=ApiResponse[GitRepoOut])
async def get_repo(
    repo_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-2 查询单个仓库详情。"""
    repo = await _service(session).get_repo(repo_id)
    return ok(repo)


@git_router.delete("/repos/{repo_id}", response_model=ApiResponse[RemovedOut])
async def delete_repo(
    repo_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-4 移除知识仓库登记。"""
    await _service(session).delete_repo(repo_id)
    return ok(RemovedOut(), msg="已移除仓库登记")


@git_router.post("/repos/{repo_id}/commit", response_model=ApiResponse[GitRepoOut])
async def commit(
    repo_id: uuid.UUID,
    payload: GitCommitIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-5 提交变更。"""
    repo, message = await _service(session).commit(
        repo_id, message=payload.message, paths=payload.paths, all_changes=payload.all
    )
    return ok(repo, msg=message)


@git_router.post("/repos/{repo_id}/pull", response_model=ApiResponse[GitRepoOut])
async def pull(
    repo_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-6 拉取远端。"""
    repo, message = await _service(session).pull(repo_id)
    return ok(repo, msg=message)


@git_router.post("/repos/{repo_id}/push", response_model=ApiResponse[GitRepoOut])
async def push(
    repo_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-7 推送远端。"""
    repo, message = await _service(session).push(repo_id)
    return ok(repo, msg=message)


@git_router.post(
    "/repos/{repo_id}/conflicts/resolve", response_model=ApiResponse[GitRepoOut]
)
async def resolve_conflict(
    repo_id: uuid.UUID,
    payload: ConflictResolveIn,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-8 解决合并冲突。"""
    repo, message = await _service(session).resolve_conflict(
        repo_id, path=payload.path, strategy=payload.strategy, content=payload.content
    )
    return ok(repo, msg=message)


@git_router.post(
    "/repos/{repo_id}/merge/continue", response_model=ApiResponse[GitRepoOut]
)
async def continue_merge(
    repo_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-9 继续合并。"""
    repo, message = await _service(session).continue_merge(repo_id)
    return ok(repo, msg=message)


@git_router.post("/repos/{repo_id}/merge/abort", response_model=ApiResponse[GitRepoOut])
async def abort_merge(
    repo_id: uuid.UUID,
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-10 中止合并。"""
    repo, message = await _service(session).abort_merge(repo_id)
    return ok(repo, msg=message)


@git_router.get("/repos/{repo_id}/log", response_model=ApiResponse[Page[GitCommitOut]])
async def repo_log(
    repo_id: uuid.UUID,
    pagination: Pagination = Depends(),
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-11 查询提交历史（分页 Page：{total, items}）。"""
    total, items = await _service(session).log_page(
        repo_id, page=pagination.page, page_size=pagination.page_size
    )
    return ok(Page(total=total, items=items))


@git_router.get(
    "/repos/{repo_id}/actions", response_model=ApiResponse[Page[GitActionOut]]
)
async def repo_actions(
    repo_id: uuid.UUID,
    pagination: Pagination = Depends(),
    session: AsyncSession = Depends(get_db),
    _user=Depends(get_current_user),
):
    """A-12 查询 Git 动作记录（分页 Page：{total, items}）。"""
    total, items = await _service(session).actions_page(
        repo_id, page=pagination.page, page_size=pagination.page_size
    )
    return ok(Page(total=total, items=items))


# ==========================================================================
# 当前工程 Git 管理（P-1～P-14）
# ==========================================================================


@git_router.get("/project/detect", response_model=ApiResponse[GitProjectDetectOut])
async def project_detect(_user=Depends(get_current_user)):
    """P-1 识别当前工程目录 / 父级目录是否为 Git 仓库。"""
    return ok(await ProjectGitService.detect())


@git_router.get("/project/status", response_model=ApiResponse[GitProjectStatusOut])
async def project_status(_user=Depends(get_current_user)):
    """P-2 工程 Git 工作台快照（状态、分支、冲突、历史、差异统计）。"""
    return ok(await ProjectGitService.status())


@git_router.post("/project/init", response_model=ApiResponse[GitProjectActionOut])
async def project_init(
    payload: GitProjectInitIn,
    _user=Depends(get_current_user),
):
    """P-3 一键初始化当前工程仓库。"""
    result = await ProjectGitService.init(payload)
    return ok(result, msg=result.message)


@git_router.get("/project/remote", response_model=ApiResponse[GitRemoteOut])
async def project_remote(_user=Depends(get_current_user)):
    """P-4 查看 origin 远程地址。"""
    status = await ProjectGitService.status()
    return ok(GitRemoteOut(url=status.remote))


@git_router.put("/project/remote", response_model=ApiResponse[GitProjectActionOut])
async def project_set_remote(
    payload: GitRemoteIn,
    _user=Depends(get_current_user),
):
    """P-5 修改 origin 远程地址。"""
    result = await ProjectGitService.set_remote(payload.url)
    return ok(result, msg=result.message)


@git_router.post("/project/remote/test", response_model=ApiResponse[GitRemoteTestOut])
async def project_test_remote(_user=Depends(get_current_user)):
    """P-6 测试远程连通性（git ls-remote）。"""
    return ok(await ProjectGitService.test_remote())


@git_router.get("/project/branches", response_model=ApiResponse[GitBranchesOut])
async def project_branches(_user=Depends(get_current_user)):
    """P-7 查询本地 / 远程分支。"""
    status = await ProjectGitService.status()
    return ok(status.branches)


@git_router.post("/project/branches", response_model=ApiResponse[GitProjectActionOut])
async def project_create_branch(
    payload: GitBranchCreateIn,
    _user=Depends(get_current_user),
):
    """P-8 新建分支。"""
    result = await ProjectGitService.create_branch(payload.name, payload.base)
    return ok(result, msg=result.message)


@git_router.post(
    "/project/branches/switch", response_model=ApiResponse[GitProjectActionOut]
)
async def project_switch_branch(
    payload: GitBranchRefIn,
    _user=Depends(get_current_user),
):
    """P-9 切换分支。"""
    result = await ProjectGitService.switch_branch(payload.name)
    return ok(result, msg=result.message)


@git_router.post(
    "/project/branches/merge", response_model=ApiResponse[GitProjectActionOut]
)
async def project_merge_branch(
    payload: GitBranchRefIn,
    _user=Depends(get_current_user),
):
    """P-10 合并分支到当前分支。"""
    result = await ProjectGitService.merge_branch(payload.name)
    return ok(result, msg=result.message)


@git_router.post(
    "/project/branches/delete", response_model=ApiResponse[GitProjectActionOut]
)
async def project_delete_branch(
    payload: GitBranchRefIn,
    _user=Depends(get_current_user),
):
    """P-11 删除本地分支。"""
    result = await ProjectGitService.delete_branch(payload.name)
    return ok(result, msg=result.message)


@git_router.post("/project/stage", response_model=ApiResponse[GitProjectActionOut])
async def project_stage(
    payload: GitStageIn,
    _user=Depends(get_current_user),
):
    """P-12 暂存文件。"""
    result = await ProjectGitService.stage(payload.paths)
    return ok(result, msg=result.message)


@git_router.post("/project/unstage", response_model=ApiResponse[GitProjectActionOut])
async def project_unstage(
    payload: GitStageIn,
    _user=Depends(get_current_user),
):
    """P-13 取消暂存。"""
    result = await ProjectGitService.unstage(payload.paths)
    return ok(result, msg=result.message)


@git_router.post("/project/commit", response_model=ApiResponse[GitProjectActionOut])
async def project_commit(
    payload: GitProjectCommitIn,
    _user=Depends(get_current_user),
):
    """P-14 提交变更。"""
    result = await ProjectGitService.commit(payload.message, payload.paths, payload.all)
    return ok(result, msg=result.message)


@git_router.post("/project/fetch", response_model=ApiResponse[GitProjectActionOut])
async def project_fetch(_user=Depends(get_current_user)):
    """P-15 获取远程更新。"""
    result = await ProjectGitService.fetch()
    return ok(result, msg=result.message)


@git_router.post("/project/pull", response_model=ApiResponse[GitProjectActionOut])
async def project_pull(_user=Depends(get_current_user)):
    """P-16 拉取远程更新。"""
    result = await ProjectGitService.pull()
    return ok(result, msg=result.message)


@git_router.post("/project/push", response_model=ApiResponse[GitProjectActionOut])
async def project_push(_user=Depends(get_current_user)):
    """P-17 推送本地提交。"""
    result = await ProjectGitService.push()
    return ok(result, msg=result.message)


@git_router.get("/project/diff", response_model=ApiResponse[GitDiffOut])
async def project_diff(
    path: str = Query(min_length=1, max_length=1024),
    staged: bool = Query(default=False),
    _user=Depends(get_current_user),
):
    """P-18 查询单文件行级差异。"""
    return ok(await ProjectGitService.diff(path, staged))


@git_router.post(
    "/project/conflicts/resolve", response_model=ApiResponse[GitProjectActionOut]
)
async def project_resolve_conflict(
    payload: ConflictResolveIn,
    _user=Depends(get_current_user),
):
    """P-19 解决冲突文件。"""
    result = await ProjectGitService.resolve_conflict(
        payload.path, payload.strategy, payload.content
    )
    return ok(result, msg=result.message)


@git_router.post(
    "/project/merge/continue", response_model=ApiResponse[GitProjectActionOut]
)
async def project_continue_merge(_user=Depends(get_current_user)):
    """P-20 继续合并。"""
    result = await ProjectGitService.continue_merge()
    return ok(result, msg=result.message)


@git_router.post("/project/merge/abort", response_model=ApiResponse[GitProjectActionOut])
async def project_abort_merge(_user=Depends(get_current_user)):
    """P-21 放弃合并。"""
    result = await ProjectGitService.abort_merge()
    return ok(result, msg=result.message)
