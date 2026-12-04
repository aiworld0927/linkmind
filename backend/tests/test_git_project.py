"""当前工程 Git 管理：识别、分支角色与行级差异解析。"""

from __future__ import annotations

import subprocess
from pathlib import Path

from app.api.v1.git.project_service import detect_sync
from app.api.v1.git.service import GitService
from app.core.config import settings


def _git(path: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-C", str(path), *args],
        check=True,
        capture_output=True,
        text=True,
        env={
            "GIT_AUTHOR_NAME": "Tester",
            "GIT_AUTHOR_EMAIL": "tester@local",
            "GIT_COMMITTER_NAME": "Tester",
            "GIT_COMMITTER_EMAIL": "tester@local",
            "GIT_TERMINAL_PROMPT": "0",
            "PATH": "/usr/local/bin:/usr/bin:/bin",
        },
    )


def test_detect_project_mode(tmp_path, monkeypatch):
    project = tmp_path / "project"
    project.mkdir()
    _git(project, "init", "-b", "main")

    monkeypatch.setattr(settings, "GIT_PROJECT_ROOT", str(project))
    monkeypatch.setattr(settings, "GIT_PROJECT_PARENT_ROOT", str(tmp_path))

    result = detect_sync()
    assert result.managed is True
    assert result.mode == "project"
    assert result.project_is_repo is True
    assert result.parent_is_repo is False
    assert result.repo_root == str(project.resolve())


def test_detect_parent_mode(tmp_path, monkeypatch):
    parent = tmp_path / "workspace"
    parent.mkdir()
    _git(parent, "init", "-b", "main")
    project = parent / "child"
    project.mkdir()

    monkeypatch.setattr(settings, "GIT_PROJECT_ROOT", str(project))
    monkeypatch.setattr(settings, "GIT_PROJECT_PARENT_ROOT", str(parent))

    result = detect_sync()
    assert result.managed is True
    assert result.mode == "parent"
    assert result.project_is_repo is False
    assert result.parent_is_repo is True
    assert result.repo_root == str(parent.resolve())


def test_detect_unmanaged(tmp_path, monkeypatch):
    project = tmp_path / "plain"
    project.mkdir()
    monkeypatch.setattr(settings, "GIT_PROJECT_ROOT", str(project))
    monkeypatch.setattr(settings, "GIT_PROJECT_PARENT_ROOT", str(tmp_path))

    result = detect_sync()
    assert result.managed is False
    assert result.mode == "unmanaged"
    assert result.repo_root is None


def test_branch_role():
    assert GitService._branch_role("main") == "main"
    assert GitService._branch_role("develop") == "develop"
    assert GitService._branch_role("feature/git") == "feature"
    assert GitService._branch_role("release/1.0") == "release"
    assert GitService._branch_role("hotfix/login") == "hotfix"
    assert GitService._branch_role("tmp/other") == "other"


def test_parse_unified():
    text = (
        "@@ -1,3 +1,4 @@\n"
        " import os\n"
        "-old line\n"
        "+new line\n"
        "+another line\n"
        " tail\n"
        "\\ No newline at end of file\n"
    )
    hunks = GitService._parse_unified(text)
    assert len(hunks) == 1
    assert hunks[0].old_start == 1
    assert hunks[0].new_start == 1
    assert [(line.type, line.old_no, line.new_no) for line in hunks[0].lines] == [
        ("context", 1, 1),
        ("del", 2, None),
        ("add", None, 2),
        ("add", None, 3),
        ("context", 3, 4),
    ]


def test_diff_untracked(tmp_path):
    project = tmp_path / "repo"
    project.mkdir()
    _git(project, "init", "-b", "main")
    (project / "new.md").write_text("第一行\n第二行\n", encoding="utf-8")

    result = GitService(project).diff("new.md")
    assert result.additions == 2
    assert result.deletions == 0
    assert len(result.hunks) == 1
    assert all(line.type == "add" for line in result.hunks[0].lines)
