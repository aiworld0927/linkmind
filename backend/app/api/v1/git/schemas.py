"""Git 模块请求/响应模型（契约见 docs/15 模块 A；P5/P6 类型修正已纳入）。"""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

GitFileState = Literal[
    "modified",
    "added",
    "deleted",
    "untracked",
    "conflict",
    "renamed",
    "copied",
    "changed",
]

ResolveStrategy = Literal["ours", "theirs", "content"]


class GitFile(BaseModel):
    path: str
    code: str
    state: GitFileState
    staged: bool
    conflict: bool


class GitConflict(BaseModel):
    path: str
    ours: str
    theirs: str
    working: str


class GitCommitOut(BaseModel):
    hash: str
    short_hash: str
    author: str
    # P5：ISO8601 datetime（原 str 无格式约定）
    date: datetime
    subject: str


class GitActionOut(BaseModel):
    id: uuid.UUID
    ts: datetime
    action: str
    message: str
    files: list[str] = Field(default_factory=list)
    ok: bool


class GitCounts(BaseModel):
    total: int = 0
    staged: int = 0
    unstaged: int = 0
    untracked: int = 0
    conflict: int = 0


class GitRepoOut(BaseModel):
    id: uuid.UUID
    name: str
    path: str  # 显示用绝对路径
    fs_path: str  # 相对 KNOWLEDGE_ROOT
    branch: str
    upstream: str | None = None
    ahead: int = 0
    behind: int = 0
    remote: str | None = None
    merging: bool = False
    files: list[GitFile] = Field(default_factory=list)
    conflicts: list[GitConflict] = Field(default_factory=list)
    counts: GitCounts = Field(default_factory=GitCounts)
    log: list[GitCommitOut] = Field(default_factory=list)
    actions: list[GitActionOut] = Field(default_factory=list)


class GitRepoListOut(BaseModel):
    """A-1 保持前端兼容的包裹结构：data = {"repos": [...]}。"""

    repos: list[GitRepoOut]


class GitRepoCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    fs_path: str = Field(default="", max_length=1024, description="相对知识库根目录的路径")
    init: bool = False
    remote_url: str | None = Field(default=None, max_length=1024)


class GitCommitIn(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    paths: list[str] | None = None
    all: bool = False

    @model_validator(mode="after")
    def _require_target(self) -> "GitCommitIn":
        if not self.all and not self.paths:
            raise ValueError("请选择要提交的文件，或勾选提交全部变更")
        return self


class ConflictResolveIn(BaseModel):
    path: str = Field(min_length=1)
    strategy: ResolveStrategy
    content: str | None = None

    @model_validator(mode="after")
    def _require_content(self) -> "ConflictResolveIn":
        if self.strategy == "content" and self.content is None:
            raise ValueError("使用自定义内容时必须提供 content")
        return self


# ==========================================================================
# 当前工程 Git 管理（/api/v1/git/project/*）
# ==========================================================================

GitProjectMode = Literal["project", "parent", "unmanaged"]


class GitProjectDetectOut(BaseModel):
    """工程 Git 识别结果：当前目录优先，其次检查上一级父目录。"""

    project_path: str
    parent_path: str
    project_is_repo: bool = False
    parent_is_repo: bool = False
    repo_root: str | None = None
    managed: bool = False
    mode: GitProjectMode = "unmanaged"


class GitBranchOut(BaseModel):
    name: str
    role: str = "other"  # main / develop / feature / release / hotfix / other
    upstream: str | None = None
    last_subject: str = ""
    current: bool = False
    remote: bool = False


class GitBranchesOut(BaseModel):
    local: list[GitBranchOut] = Field(default_factory=list)
    remote: list[GitBranchOut] = Field(default_factory=list)


class GitFileStat(BaseModel):
    additions: int = 0
    deletions: int = 0


class GitProjectStatusOut(BaseModel):
    """工程 Git 工作台快照。"""

    detect: GitProjectDetectOut
    branch: str = ""
    upstream: str | None = None
    ahead: int = 0
    behind: int = 0
    remote: str | None = None
    merging: bool = False
    files: list[GitFile] = Field(default_factory=list)
    conflicts: list[GitConflict] = Field(default_factory=list)
    counts: GitCounts = Field(default_factory=GitCounts)
    branches: GitBranchesOut = Field(default_factory=GitBranchesOut)
    log: list[GitCommitOut] = Field(default_factory=list)
    file_stats: dict[str, GitFileStat] = Field(default_factory=dict)
    graph: str = ""


class GitProjectInitIn(BaseModel):
    default_branch: str = Field(default="main", min_length=1, max_length=120)
    remote_url: str | None = Field(default=None, max_length=1024)
    create_gitignore: bool = True
    initial_commit: bool = True


class GitRemoteIn(BaseModel):
    url: str = Field(min_length=1, max_length=1024)


class GitRemoteOut(BaseModel):
    url: str | None = None


class GitRemoteTestOut(BaseModel):
    ok: bool
    message: str
    heads: int = 0


class GitStageIn(BaseModel):
    paths: list[str] = Field(min_length=1)


class GitProjectCommitIn(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    paths: list[str] | None = None
    all: bool = False

    @model_validator(mode="after")
    def _require_target(self) -> "GitProjectCommitIn":
        if not self.all and not self.paths:
            raise ValueError("请选择要提交的文件，或勾选提交全部变更")
        return self


class GitBranchCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    base: str | None = Field(default=None, max_length=120)
    checkout: bool = True  # 创建后是否立即切换过去


class GitBranchRefIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class GitDiffLine(BaseModel):
    type: Literal["context", "add", "del", "conflict"]
    old_no: int | None = None
    new_no: int | None = None
    content: str = ""


class GitDiffHunk(BaseModel):
    old_start: int = 0
    new_start: int = 0
    lines: list[GitDiffLine] = Field(default_factory=list)


class GitDiffOut(BaseModel):
    path: str
    staged: bool = False
    additions: int = 0
    deletions: int = 0
    hunks: list[GitDiffHunk] = Field(default_factory=list)


class GitProjectActionOut(BaseModel):
    """工程 Git 操作结果：消息 + 最新快照，前端一次请求即可刷新。"""

    message: str
    status: GitProjectStatusOut
