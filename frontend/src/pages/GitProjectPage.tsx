import { useCallback, useEffect, useMemo, useState } from 'react';
import { message, Modal } from 'antd';
import { useLocation } from 'react-router-dom';
import { ProjectDiffDialog } from '@/features/git/ProjectDiffDialog';
import { createProjectGitApi } from '@/features/git/projectApi';
import { useAppStore } from '@/store';
import { stateMeta } from '@/features/git/labels';
import type {
  GitBranch,
  GitConflict,
  GitDiff,
  GitFile,
  GitProjectAction,
  GitProjectStatus,
} from '@/features/git/types';
import { errorMessage } from '@/utils/http';
import type { ApiResult } from '@/utils/http';

type TabKey = 'changes' | 'branches' | 'remote' | 'conflicts' | 'flow';

const ROLE_LABEL: Record<string, string> = {
  main: 'main',
  develop: 'develop',
  feature: 'feature',
  release: 'release',
  hotfix: 'hotfix',
  other: '其他',
};

const TAB_LABEL: Record<TabKey, string> = {
  changes: '变更',
  branches: '分支',
  remote: '远程',
  conflicts: '冲突',
  flow: 'GitFlow / 历史',
};

/**
 * 当前工程 Git 管理页（正式实现，对应原型 demo-git.html）。
 *
 * 入口在脑图页顶部工具栏；页面直接操作 GIT_PROJECT_ROOT 指向的工程目录。
 * 所有写操作成功后后端返回最新快照，页面一次更新状态、分支、冲突与历史。
 */
export function GitProjectPage(): JSX.Element {
  const location = useLocation();
  const mapId = useMemo(
    () => new URLSearchParams(location.search).get('mapId'),
    [location.search],
  );
  const maps = useAppStore((s) => s.maps);
  const currentMap = useMemo(
    () => (mapId ? maps.find((item) => item.id === mapId) ?? null : null),
    [maps, mapId],
  );
  // 当前脑图绑定的磁盘目录（相对知识库根目录或绝对路径），传给后端作为 Git 工程根目录
  const projectPath = currentMap?.fs_path ?? null;
  const api = useMemo(() => createProjectGitApi(projectPath), [projectPath]);
  const waitingMap = Boolean(mapId) && !currentMap && maps.length === 0;
  const mapMissing = Boolean(mapId) && !currentMap && maps.length > 0;
  const noProject = Boolean(mapId) && currentMap !== null && !currentMap.fs_path;

  const [status, setStatus] = useState<GitProjectStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<TabKey>('changes');

  const [checked, setChecked] = useState<string[]>([]);
  const [commitMsg, setCommitMsg] = useState('');

  const [initBranch, setInitBranch] = useState('main');
  const [initRemote, setInitRemote] = useState('');
  const [initIgnore, setInitIgnore] = useState(true);
  const [initCommit, setInitCommit] = useState(true);

  const [branchType, setBranchType] = useState('feature');
  const [branchName, setBranchName] = useState('');

  const [remoteUrl, setRemoteUrl] = useState('');
  const [remoteTest, setRemoteTest] = useState('');

  const [selectedConflict, setSelectedConflict] = useState(0);
  const [conflictContent, setConflictContent] = useState('');

  const [diffOpen, setDiffOpen] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diff, setDiff] = useState<GitDiff | null>(null);

  const load = useCallback(async (silent = false): Promise<void> => {
    if (!silent) setLoading(true);
    try {
      const result = await api.status();
      setStatus(result.data);
      setRemoteUrl(result.data.remote ?? '');
      setError('');
    } catch (err) {
      setError(errorMessage(err, '加载 Git 状态失败'));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (waitingMap || mapMissing || noProject) return;
    void load();
  }, [load, waitingMap, mapMissing, noProject]);

  const activeConflict: GitConflict | null = useMemo(
    () => status?.conflicts[selectedConflict] ?? null,
    [status, selectedConflict],
  );

  useEffect(() => {
    setConflictContent(activeConflict?.working ?? '');
  }, [activeConflict]);

  useEffect(() => {
    if (!status) return;
    if (selectedConflict > status.conflicts.length - 1) {
      setSelectedConflict(Math.max(0, status.conflicts.length - 1));
    }
  }, [status, selectedConflict]);

  /** 统一处理写操作：成功后刷新快照、清空勾选并提示。 */
  const runAction = useCallback(
    async (
      action: () => Promise<ApiResult<GitProjectAction>>,
      fallback: string,
    ): Promise<boolean> => {
      setBusy(true);
      try {
        const result = await action();
        setStatus(result.data.status);
        setRemoteUrl(result.data.status.remote ?? '');
        setChecked([]);
        setError('');
        if (result.data.status.conflicts.length) setTab('conflicts');
        const text = result.msg || result.data.message || fallback;
        if (text.includes('冲突')) message.warning(text);
        else message.success(text);
        return true;
      } catch (err) {
        message.error(errorMessage(err, fallback));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const openDiff = useCallback(async (file: GitFile): Promise<void> => {
    setDiffOpen(true);
    setDiffLoading(true);
    setDiff(null);
    try {
      const result = await api.diff(file.path, file.staged);
      setDiff(result.data);
    } catch (err) {
      message.error(errorMessage(err, '读取文件差异失败'));
      setDiffOpen(false);
    } finally {
      setDiffLoading(false);
    }
  }, [api]);

  const files = status?.files ?? [];
  const pendingFiles = files.filter((file) => !file.conflict);
  const counts = status?.counts;
  const detect = status?.detect;
  const managed = Boolean(detect?.managed);
  const conflictCount = status?.conflicts.length ?? 0;

  const checkAll = (on: boolean): void => {
    setChecked(on ? pendingFiles.map((file) => file.path) : []);
  };

  const toggleOne = (path: string): void => {
    setChecked((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    );
  };

  const stage = async (paths: string[]): Promise<void> => {
    if (!paths.length) {
      message.warning('请先勾选文件');
      return;
    }
    await runAction(() => api.stage(paths), '已暂存');
  };

  const unstage = async (paths: string[]): Promise<void> => {
    if (!paths.length) {
      message.warning('请先勾选文件');
      return;
    }
    await runAction(() => api.unstage(paths), '已取消暂存');
  };

  const doCommit = async (all: boolean): Promise<void> => {
    const text = commitMsg.trim();
    if (!text) {
      message.warning('请填写提交信息');
      return;
    }
    if (!all && !checked.length) {
      message.warning('请先勾选要提交的文件，或使用「提交全部」');
      return;
    }
    const ok = await runAction(
      () => api.commit(text, all ? null : checked, all),
      '提交完成',
    );
    if (ok) setCommitMsg('');
  };

  const doCreateBranch = async (checkout = true): Promise<void> => {
    const raw = branchName.trim();
    if (!raw) {
      message.warning('请填写分支名称');
      return;
    }
    const name = raw.includes('/') ? raw : `${branchType}/${raw}`;
    const ok = await runAction(
      () => api.createBranch(name, undefined, checkout),
      checkout ? `已创建并切换到 ${name}` : `已创建分支 ${name}`,
    );
    if (ok) setBranchName('');
  };

  const switchBranch = async (branch: GitBranch): Promise<void> => {
    await runAction(() => api.switchBranch(branch.name), `已切换到 ${branch.name}`);
  };

  const mergeBranch = (branch: GitBranch): void => {
    Modal.confirm({
      title: '合并分支',
      content: `将「${branch.name}」合并到当前分支「${status?.branch ?? ''}」？`,
      okText: '合并',
      cancelText: '取消',
      onOk: async () => {
        await runAction(
          () => api.mergeBranch(branch.name),
          `已合并 ${branch.name}`,
        );
      },
    });
  };

  const deleteBranch = (branch: GitBranch): void => {
    Modal.confirm({
      title: '删除本地分支',
      content: `删除「${branch.name}」？仅删除本地分支，不影响远程分支。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        await runAction(
          () => api.deleteBranch(branch.name),
          `已删除 ${branch.name}`,
        );
      },
    });
  };

  const checkoutRemote = async (branch: GitBranch): Promise<void> => {
    const localName = branch.name.includes('/')
      ? branch.name.slice(branch.name.indexOf('/') + 1)
      : branch.name;
    await runAction(
      () => api.createBranch(localName, branch.name),
      `已检出 ${branch.name}`,
    );
  };

  const saveRemote = async (): Promise<void> => {
    const url = remoteUrl.trim();
    if (!url) {
      message.warning('远程地址不能为空');
      return;
    }
    await runAction(() => api.setRemote(url), '远程地址已更新');
  };

  const testRemote = async (): Promise<void> => {
    try {
      const result = await api.testRemote();
      setRemoteTest(result.data.message);
      if (result.data.ok) message.success(result.data.message);
      else message.error(result.data.message);
    } catch (err) {
      message.error(errorMessage(err, '连接测试失败'));
    }
  };

  const resolveConflict = async (strategy: 'ours' | 'theirs' | 'content'): Promise<void> => {
    if (!activeConflict) return;
    if (strategy === 'content' && /^(<{7}|={7}|>{7})/m.test(conflictContent)) {
      message.warning('合并结果中仍有冲突标记，请先清理');
      return;
    }
    await runAction(
      () =>
        api.resolveConflict(
          activeConflict.path,
          strategy,
          strategy === 'content' ? conflictContent : undefined,
        ),
      '已标记冲突解决',
    );
  };

  const continueMerge = async (): Promise<void> => {
    await runAction(api.continueMerge, '合并完成');
  };

  const abortMerge = (): void => {
    Modal.confirm({
      title: '放弃合并',
      content: '放弃本次合并？已处理的冲突将被撤销。',
      okText: '放弃合并',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        await runAction(api.abortMerge, '已放弃合并');
      },
    });
  };

  const tabCounts: Record<TabKey, number | null> = {
    changes: pendingFiles.length,
    branches: null,
    remote: null,
    conflicts: conflictCount,
    flow: null,
  };

  if (waitingMap) {
    return (
      <div className="gp-page">
        <div id="wrap">
          <div className="empty-state">正在加载当前脑图…</div>
        </div>
      </div>
    );
  }

  if (mapMissing || noProject) {
    return (
      <div className="gp-page">
        <div id="wrap">
          <div className="empty-state" role="alert" style={{ color: '#b91c1c' }}>
            {mapMissing
              ? '未找到当前脑图，无法确定 Git 工程目录。'
              : '当前脑图未绑定磁盘目录（DB 真源），无法进行 Git 管理。'}
          </div>
        </div>
      </div>
    );
  }

  if (loading && !status) {
    return (
      <div className="gp-page">
        <div id="wrap">
          <div className="empty-state">正在识别当前工程 Git 状态…</div>
        </div>
      </div>
    );
  }

  if (error && !status) {
    return (
      <div className="gp-page">
        <div id="wrap">
          <div className="empty-state" role="alert" style={{ color: '#b91c1c' }}>
            加载 Git 状态失败：{error}
            <div style={{ marginTop: 12 }}>
              <button className="mini" onClick={() => void load()}>
                重试
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="gp-page">
      <div id="wrap">
      {/* 一、工程识别 */}
      <section className="card">
        <h3>
          工程 Git 识别
          <span>
            {detect?.project_is_repo
              ? '已识别当前目录为 Git 仓库，无需检查上级目录'
              : '优先检测当前工程目录，未命中时检查上一级父目录'}
          </span>
        </h3>
        <div className="gp-detect">
          <div className="gp-detect-row">
            <span className="k">当前工程</span>
            <code>{detect?.project_path ?? '-'}</code>
            <span className={`git-badge ${detect?.project_is_repo ? 'g-added' : 'g-untracked'}`}>
              {detect?.project_is_repo ? 'Git 仓库' : '非仓库'}
            </span>
          </div>
          <div className="gp-scan">
            <div className="gp-scan-item">
              <span className={`gp-dot ${detect?.project_is_repo ? 'ok' : 'no'}`}>
                {detect?.project_is_repo ? '✓' : '×'}
              </span>
              当前目录 .git
              <span className="path">{detect?.project_path}/.git</span>
              <span className={`git-badge ${detect?.project_is_repo ? 'g-added' : 'g-untracked'}`}>
                {detect?.project_is_repo ? '已找到' : '未找到'}
              </span>
            </div>
            {!detect?.project_is_repo && (
              <div className="gp-scan-item">
                <span className={`gp-dot ${detect?.parent_is_repo ? 'ok' : 'no'}`}>
                  {detect?.parent_is_repo ? '✓' : '×'}
                </span>
                父级目录 .git
                <span className="path">{detect?.parent_path}/.git</span>
                <span className={`git-badge ${detect?.parent_is_repo ? 'g-added' : 'g-untracked'}`}>
                  {detect?.parent_is_repo ? '已找到' : '未找到'}
                </span>
              </div>
            )}
          </div>
          <div
            className={`gp-result ${
              detect?.mode === 'project' ? 'ok' : detect?.mode === 'parent' ? 'warn' : 'todo'
            }`}
          >
            {detect?.mode === 'project' && (
              <>
                <b>识别结果：当前工程已被 Git 管理</b>
                <br />
                仓库根目录 <code>{detect?.repo_root}</code>
              </>
            )}
            {detect?.mode === 'parent' && (
              <>
                <b>识别结果：父级目录已被 Git 管理</b>
                <br />
                当前工程未直接被管理，检测到父级仓库 <code>{detect?.repo_root}</code>，提交会作用于父级仓库。
              </>
            )}
            {detect?.mode === 'unmanaged' && (
              <>
                <b>识别结果：尚未纳入 Git 管理</b>
                <br />
                当前工程与父级目录均未检测到 <code>.git</code>，可使用下方「一键初始化」。
              </>
            )}
          </div>
        </div>
      </section>

      {/* 二、未初始化 */}
      {!managed && (
        <section className="card gp-init">
          <h3>一键初始化</h3>
          <p className="gp-init-desc">
            在当前工程目录执行 <code>git init</code>，按需生成 .gitignore、绑定远程地址并创建首次提交。
          </p>
          <div className="gp-init-form">
            <div>
              <label>初始分支</label>
              <select value={initBranch} onChange={(e) => setInitBranch(e.target.value)}>
                <option value="main">main</option>
                <option value="develop">develop</option>
              </select>
            </div>
            <div>
              <label>远程地址（可选）</label>
              <input
                value={initRemote}
                onChange={(e) => setInitRemote(e.target.value)}
                placeholder="git@github.com:team/linkmind.git"
              />
            </div>
          </div>
          <div className="gp-init-checks">
            <label>
              <input
                type="checkbox"
                checked={initIgnore}
                onChange={(e) => setInitIgnore(e.target.checked)}
              />
              生成 .gitignore
            </label>
            <label>
              <input
                type="checkbox"
                checked={initCommit}
                onChange={(e) => setInitCommit(e.target.checked)}
              />
              创建首次提交
            </label>
          </div>
          <div style={{ marginTop: 16 }}>
            <button
              className="mini primary"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () =>
                    api.init({
                      default_branch: initBranch,
                      remote_url: initRemote.trim() || null,
                      create_gitignore: initIgnore,
                      initial_commit: initCommit,
                    }),
                  '初始化完成',
                )
              }
            >
              一键初始化
            </button>
          </div>
        </section>
      )}

      {/* 三、已初始化工作台 */}
      {managed && status && (
        <>
          <section className="card">
            <div className="gp-repo-summary">
              <span className="gp-branch-pill" title="当前分支">
                <span className="sw" />
                {status.branch || 'HEAD'}
              </span>
              {status.branches.local.some((branch) => !branch.current) && (
                <span className="gp-branch-switch">
                  <span className="gp-branch-switch-label">快速切换</span>
                  {status.branches.local
                    .filter((branch) => !branch.current)
                    .map((branch) => (
                      <button
                        key={branch.name}
                        type="button"
                        className="gp-branch-chip"
                        disabled={busy || status.merging}
                        title={`切换到 ${branch.name}`}
                        onClick={() => void switchBranch(branch)}
                      >
                        {branch.name}
                      </button>
                    ))}
                </span>
              )}
              <span className="gp-repo-root">仓库根目录：{detect?.repo_root}</span>
              <span style={{ flex: 1 }} />
              <button
                className="mini"
                disabled={busy}
                onClick={() => void runAction(api.fetch, 'fetch 完成')}
              >
                fetch
              </button>
              <button
                className="mini"
                disabled={busy || status.merging}
                onClick={() => void runAction(api.pull, '拉取完成')}
              >
                拉取
              </button>
              <button
                className="mini primary"
                disabled={busy || status.merging}
                onClick={() => void runAction(api.push, '推送完成')}
              >
                推送
              </button>
            </div>
            {detect?.mode === 'parent' && (
              <div className="gp-warn">
                当前工程位于父级仓库 <code>{detect?.repo_root}</code> 内，提交 / 分支操作会影响父级仓库中的其他内容，请谨慎操作。
              </div>
            )}
            <div className="summary">
              <span>
                上游 <b>{status.upstream || '未设置'}</b>
              </span>
              <span
                className={status.ahead ? 'good' : ''}
                title="本地领先上游的提交数，推送后清零"
              >
                待推送 <b>{status.ahead}</b> 个提交
              </span>
              <span
                className={status.behind ? 'bad' : ''}
                title="上游领先本地的提交数；点击 fetch 更新远程状态后再拉取"
              >
                待拉取 <b>{status.behind}</b> 个提交
              </span>
              <span>
                已暂存 <b>{counts?.staged ?? 0}</b>
              </span>
              <span>
                未暂存 <b>{counts?.unstaged ?? 0}</b>
              </span>
              <span>
                未跟踪 <b>{counts?.untracked ?? 0}</b>
              </span>
              <span className={conflictCount ? 'bad' : ''}>
                冲突 <b>{conflictCount}</b>
              </span>
              {status.merging && <span className="bad">合并进行中</span>}
            </div>
          </section>

          <nav className="gp-tabs">
            {(Object.keys(TAB_LABEL) as TabKey[]).map((key) => (
              <button
                key={key}
                className={tab === key ? 'on' : ''}
                onClick={() => setTab(key)}
              >
                {TAB_LABEL[key]}
                {tabCounts[key] !== null && (
                  <span className={`gp-count ${key === 'conflicts' && conflictCount ? 'red' : ''}`}>
                    {tabCounts[key]}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {tab === 'changes' && (
            <section className="card">
              <div className="gp-panel-hd">
                <h3>
                  变更文件 <span>共 {pendingFiles.length} 个</span>
                </h3>
                <span style={{ flex: 1 }} />
                <button className="mini" onClick={() => checkAll(true)}>
                  全选
                </button>
                <button className="mini" onClick={() => checkAll(false)}>
                  取消选择
                </button>
                <button className="mini" disabled={busy} onClick={() => void stage(checked)}>
                  暂存选中
                </button>
                <button className="mini" disabled={busy} onClick={() => void unstage(checked)}>
                  取消暂存
                </button>
              </div>
              <div className="gp-tip">点击文件名可查看行级差异；冲突文件需先到「冲突」页解决。</div>
              <table className="files">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}>
                      <input
                        type="checkbox"
                        checked={pendingFiles.length > 0 && checked.length === pendingFiles.length}
                        onChange={(e) => checkAll(e.target.checked)}
                      />
                    </th>
                    <th>文件</th>
                    <th style={{ width: 92 }}>状态</th>
                    <th style={{ width: 84 }}>改动</th>
                    <th style={{ width: 80 }}>暂存</th>
                    <th style={{ width: 92 }} />
                  </tr>
                </thead>
                <tbody>
                  {!files.length && (
                    <tr>
                      <td colSpan={6}>
                        <div className="empty">工作区干净，没有待处理的变更</div>
                      </td>
                    </tr>
                  )}
                  {files.map((file) => {
                    const meta = stateMeta(file.state);
                    const stat = status.file_stats[file.path];
                    return (
                      <tr key={file.path}>
                        <td>
                          <input
                            type="checkbox"
                            disabled={file.conflict}
                            checked={checked.includes(file.path)}
                            onChange={() => toggleOne(file.path)}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="gp-file-link"
                            title="查看行级差异"
                            onClick={() => void openDiff(file)}
                          >
                            {file.path}
                          </button>
                        </td>
                        <td>
                          <span className={`git-badge g-${file.state}`}>{meta.label}</span>
                        </td>
                        <td className="gp-diff-sum">
                          {file.conflict ? (
                            <span className="none">—</span>
                          ) : (
                            <>
                              <span className="add">+{stat?.additions ?? 0}</span>{' '}
                              <span className="del">-{stat?.deletions ?? 0}</span>
                            </>
                          )}
                        </td>
                        <td>
                          {file.conflict ? (
                            <span className="conflict-txt">冲突</span>
                          ) : file.staged ? (
                            <span className="staged">已暂存</span>
                          ) : (
                            <span className="unstaged">未暂存</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {file.conflict ? (
                            <button className="mini" onClick={() => setTab('conflicts')}>
                              去解决
                            </button>
                          ) : (
                            <button
                              className="mini"
                              disabled={busy}
                              onClick={() =>
                                void (file.staged
                                  ? unstage([file.path])
                                  : stage([file.path]))
                              }
                            >
                              {file.staged ? '取消暂存' : '暂存'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="gp-commit">
                <input
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  placeholder="提交信息，例如：补充 Git 管理功能"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void doCommit(false);
                    }
                  }}
                />
                <button className="mini primary" disabled={busy} onClick={() => void doCommit(false)}>
                  提交暂存
                </button>
                <button className="mini" disabled={busy} onClick={() => void doCommit(true)}>
                  提交全部
                </button>
              </div>
            </section>
          )}

          {tab === 'branches' && (
            <section className="card">
              <div className="gp-panel-hd">
                <h3>分支管理</h3>
              </div>
              <div className="gp-create-branch">
                <select value={branchType} onChange={(e) => setBranchType(e.target.value)}>
                  <option value="main">main</option>
                  <option value="feature">feature</option>
                  <option value="release">release</option>
                  <option value="hotfix">hotfix</option>
                  <option value="develop">develop</option>
                </select>
                <input
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="分支名称，例如：git-management"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void doCreateBranch();
                    }
                  }}
                />
                <button className="mini" disabled={busy} onClick={() => void doCreateBranch(false)}>
                  新建分支
                </button>
                <button className="mini primary" disabled={busy} onClick={() => void doCreateBranch()}>
                  新建并切换
                </button>
              </div>
              <div className="gp-tip">当前分支已高亮；删除分支前请确认已合并，避免丢失提交。</div>
              <table className="files">
                <thead>
                  <tr>
                    <th>本地分支</th>
                    <th style={{ width: 90 }}>类型</th>
                    <th style={{ width: 170 }}>上游</th>
                    <th>最近提交</th>
                    <th style={{ width: 200 }} />
                  </tr>
                </thead>
                <tbody>
                  {status.branches.local.map((branch) => (
                    <tr key={branch.name} className={branch.current ? 'gp-current-row' : ''}>
                      <td>
                        <code>{branch.name}</code>
                        {branch.current && <span className="git-badge g-added" style={{ marginLeft: 6 }}>当前</span>}
                      </td>
                      <td>
                        <span className={`gp-role ${branch.role}`}>{ROLE_LABEL[branch.role] ?? branch.role}</span>
                      </td>
                      <td>
                        <code>{branch.upstream || '—'}</code>
                      </td>
                      <td>{branch.last_subject || '—'}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className="mini"
                          disabled={busy || branch.current}
                          onClick={() => void switchBranch(branch)}
                        >
                          切换
                        </button>{' '}
                        <button
                          className="mini"
                          disabled={busy || branch.current || status.merging}
                          onClick={() => mergeBranch(branch)}
                        >
                          合并到当前
                        </button>{' '}
                        <button
                          className="mini"
                          disabled={busy || branch.current}
                          onClick={() => deleteBranch(branch)}
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3 style={{ marginTop: 20 }}>远程分支</h3>
              <table className="files">
                <thead>
                  <tr>
                    <th>远程分支</th>
                    <th style={{ width: 90 }}>类型</th>
                    <th style={{ width: 110 }} />
                  </tr>
                </thead>
                <tbody>
                  {!status.branches.remote.length && (
                    <tr>
                      <td colSpan={3}>
                        <div className="empty">未检测到远程分支</div>
                      </td>
                    </tr>
                  )}
                  {status.branches.remote.map((branch) => (
                    <tr key={branch.name}>
                      <td>
                        <code>{branch.name}</code>
                      </td>
                      <td>
                        <span className={`gp-role ${branch.role}`}>{ROLE_LABEL[branch.role] ?? branch.role}</span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button className="mini" disabled={busy} onClick={() => void checkoutRemote(branch)}>
                          检出
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {tab === 'remote' && (
            <section className="card">
              <div className="gp-panel-hd">
                <h3>远程仓库</h3>
              </div>
              <div className="gp-tip">查看并修改 origin 地址，保存后建议执行一次 fetch 验证连通性。</div>
              <div className="gp-remote-form">
                <input
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="git@github.com:team/linkmind.git"
                />
                <button className="mini" disabled={busy} onClick={() => void testRemote()}>
                  测试连接
                </button>
                <button className="mini primary" disabled={busy} onClick={() => void saveRemote()}>
                  保存地址
                </button>
              </div>
              <div className="gp-remote-meta">
                <span>
                  名称 <b>origin</b>
                </span>
                <span>
                  协议 <b>{/^git@/.test(remoteUrl) ? 'SSH' : 'HTTPS'}</b>
                </span>
                <span>
                  地址 <b>{remoteUrl || '未设置'}</b>
                </span>
                {remoteTest && (
                  <span>
                    测试 <b>{remoteTest}</b>
                  </span>
                )}
              </div>
              <h3 style={{ marginTop: 20 }}>上游追踪</h3>
              <table className="files">
                <thead>
                  <tr>
                    <th>本地分支</th>
                    <th>上游分支</th>
                    <th style={{ width: 110 }}>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {status.branches.local.map((branch) => (
                    <tr key={branch.name}>
                      <td>
                        <code>{branch.name}</code>
                      </td>
                      <td>
                        <code>{branch.upstream || '未设置'}</code>
                      </td>
                      <td>
                        {branch.upstream ? (
                          <span className="git-badge g-added">已追踪</span>
                        ) : (
                          <span className="git-badge g-untracked">未追踪</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {tab === 'conflicts' && (
            <section className="card">
              <div className="gp-panel-hd">
                <h3>
                  冲突解决 <span>{conflictCount ? `剩余 ${conflictCount} 个文件` : ''}</span>
                </h3>
                <span style={{ flex: 1 }} />
                {status.merging && (
                  <>
                    <button className="mini" disabled={busy} onClick={() => abortMerge()}>
                      放弃合并
                    </button>
                    <button
                      className="mini primary"
                      disabled={busy || conflictCount > 0}
                      onClick={() => void continueMerge()}
                    >
                      继续合并
                    </button>
                  </>
                )}
              </div>
              {!activeConflict && (
                <div className="empty-state">
                  当前没有冲突
                  {status.merging ? '，可以继续完成合并。' : '。'}
                </div>
              )}
              {activeConflict && (
                <>
                  <div className="gp-merge-banner">
                    <b>合并进行中</b>
                    <span>
                      <code>{status.upstream || 'remote'}</code> → <code>{status.branch}</code>
                    </span>
                  </div>
                  <div className="conflict">
                    <div className="cf-hd">
                      <b>{activeConflict.path}</b>
                      {conflictCount > 1 && (
                        <>
                          <span style={{ flex: 1 }} />
                          <select
                            value={selectedConflict}
                            onChange={(e) => setSelectedConflict(Number(e.target.value))}
                          >
                            {status.conflicts.map((item, index) => (
                              <option key={item.path} value={index}>
                                {item.path}
                              </option>
                            ))}
                          </select>
                        </>
                      )}
                    </div>
                    <div className="cf-cols">
                      <div>
                        <div className="cf-label">本地版本（ours · HEAD）</div>
                        <textarea readOnly rows={6} value={activeConflict.ours} />
                      </div>
                      <div>
                        <div className="cf-label">远端版本（theirs · origin）</div>
                        <textarea readOnly rows={6} value={activeConflict.theirs} />
                      </div>
                    </div>
                    <div className="cf-label" style={{ marginTop: 10 }}>
                      合并结果（可编辑，需移除冲突标记）
                    </div>
                    <textarea
                      className="cf-edit"
                      rows={8}
                      value={conflictContent}
                      onChange={(e) => setConflictContent(e.target.value)}
                    />
                    <div className="cf-act">
                      <button className="mini" disabled={busy} onClick={() => void resolveConflict('ours')}>
                        采用本地
                      </button>
                      <button className="mini" disabled={busy} onClick={() => void resolveConflict('theirs')}>
                        采用远端
                      </button>
                      <button className="mini primary" disabled={busy} onClick={() => void resolveConflict('content')}>
                        保存并标记解决
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}

          {tab === 'flow' && (
            <section className="card">
              <div className="gp-panel-hd">
                <h3>
                  GitFlow 分支视图 <span>main / develop / feature / release / hotfix</span>
                </h3>
              </div>
              <div className="gp-flow-legend">
                {(['main', 'develop', 'feature', 'release', 'hotfix'] as const).map((role) => (
                  <span key={role}>
                    <i className={`gp-legend-dot ${role}`} />
                    {ROLE_LABEL[role]}
                  </span>
                ))}
              </div>
              <div className="gp-flow-branches">
                {status.branches.local.map((branch) => (
                  <span key={branch.name} className={`gp-role ${branch.role}`}>
                    {branch.name}
                    {branch.current ? ' · 当前' : ''}
                  </span>
                ))}
              </div>
              <pre className="gp-graph">{status.graph || '暂无提交记录'}</pre>
              <div className="gp-tip">
                GitFlow 约定：feature 合入 develop；release 从 develop 切出并合回 main/develop；hotfix 从 main 切出并同时合回 main/develop。
              </div>

              <h3 style={{ marginTop: 20 }}>提交历史</h3>
              <div className="list">
                {!status.log.length && <div className="empty">暂无提交</div>}
                {status.log.map((commit) => (
                  <div className="row" key={commit.hash}>
                    <span className="t">{new Date(commit.date).toLocaleString('zh-CN')}</span>{' '}
                    <span className="gp-hash">{commit.short_hash}</span> {commit.author}
                    <br />
                    {commit.subject}
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <ProjectDiffDialog
        open={diffOpen}
        diff={diff}
        loading={diffLoading}
        onClose={() => setDiffOpen(false)}
      />
      </div>
    </div>
  );
}

export default GitProjectPage;
