import { useEffect } from 'react';
import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { ConfigProvider, Modal, message } from 'antd';
import HomePage from '@/pages/HomePage';
import MindMapPage from '@/pages/MindMapPage';
import GitPage from '@/pages/GitPage';
import GitProjectPage from '@/pages/GitProjectPage';
import NotePage from '@/pages/NotePage';
import Modals, { confirmSwitchMapMode } from '@/features/mindmap/Modals';
import { useAppStore } from '@/store';
import { errorMessage } from '@/utils/http';

/**
 * 顶栏逻辑：根据当前路由 / activeMapId 决定显示 `#homeTools` 还是 `#mapTools`。
 * `openPicker / logOpen / exportMaps` 复用 zustand store。
 */
function TopBar(): JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();

  const searchKeyword = useAppStore((s) => s.searchKeyword);
  const search = useAppStore((s) => s.search);
  const zoom = useAppStore((s) => s.zoom);
  const expandAll = useAppStore((s) => s.expandAll);
  const toggleLog = useAppStore((s) => s.toggleLog);
  const openSide = useAppStore((s) => s.openSide);
  const goHome = useAppStore((s) => s.goHome);
  const openModal = useAppStore((s) => s.openModal);
  const exportMaps = useAppStore((s) => s.exportMaps);
  const logOp = useAppStore((s) => s.logOp);
  /** 当前脑图（用于顶栏模式切换按钮；未进入地图时为 null） */
  const activeMap = useAppStore((s) => s.maps.find((m) => m.id === s.activeMapId) ?? null);

  const isMindMap = location.pathname.startsWith('/map/');
  /** Git 管理页携带的脑图 id，用于「返回脑图」 */
  const gitMapId = new URLSearchParams(location.search).get('mapId');

  // 顶栏：全局快捷键 Escape 关闭弹窗
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      const modal = useAppStore.getState().modal;
      const anyOpen = modal !== null || useAppStore.getState().sideOpen || useAppStore.getState().logOpen || useAppStore.getState().ctxMenu;
      if (!anyOpen) return;
      if (modal) {
        useAppStore.getState().closeModal();
      } else if (useAppStore.getState().sideOpen) {
        useAppStore.getState().closeSide();
      } else if (useAppStore.getState().ctxMenu) {
        useAppStore.getState().closeCtx();
      } else if (useAppStore.getState().logOpen) {
        useAppStore.getState().toggleLog(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const doExport = (): void => {
    void exportMaps();
  };

  const doFit = (): void => {
    const w = window as unknown as { __lmFit?: () => void };
    w.__lmFit?.();
  };

  return (
    <div id="bar">
      <div
        id="brand"
        style={{ cursor: 'pointer' }}
        onClick={() => {
          goHome();
          navigate('/');
        }}
      >
        LinkMind
      </div>

      {isMindMap && (
        <button
          className="mini backHome"
          onClick={() => {
            goHome();
            navigate('/');
          }}
        >
          返回首页
        </button>
      )}

      <span id="hint">
        {isMindMap
          ? '左键点击节点展开/收起 · 右键打开操作菜单 · 滚轮缩放 · 拖拽平移'
          : '点击区块进入对应脑图'}
      </span>

      <span className="sp" />

      {!isMindMap && location.pathname === '/' && (
        <div id="homeTools">
          <button className="mini" onClick={() => openModal({ kind: 'picker' })}>
            导入知识地图
          </button>
          <button className="mini" onClick={doExport}>
            导出
          </button>
          <button
            className="mini"
            title="查看已删除的知识地图，可永久删除"
            onClick={() => openModal({ kind: 'trash' })}
          >
            回收站
          </button>
          <button className="mini" onClick={() => toggleLog()}>
            操作记录
          </button>
        </div>
      )}

      {isMindMap && (
        <div id="mapTools">
          <input
            id="q"
            placeholder="搜索关键词"
            value={searchKeyword}
            onChange={(e) => search(e.target.value)}
          />
          <button className="mini" onClick={expandAll}>
            全部展开
          </button>
          <button
            className="mini"
            onClick={() => {
              // 收起到一级 = 清 folded 后再把所有 d>=1 且有 kids 的收起来
              const state = useAppStore.getState();
              const { activeMapId, collapsed } = state;
              if (!activeMapId) return;
              // 简化：清空，把顶层的子节点都收起来
              const next = new Set<string>(collapsed);
              state.maps.forEach((m) => {
                if (m.id !== activeMapId) return;
                (m.nodes || []).forEach((n) => {
                  if (n.children && n.children.length) next.add(n.id);
                });
              });
              useAppStore.setState({ collapsed: next });
              logOp('收起到一级');
            }}
          >
            收起到一级
          </button>
          <button className="mini" onClick={doFit}>
            居中布局
          </button>
          <button
            className="mini"
            title="用 TXT 缩进大纲查看/修改整棵脑图结构（仅 DB 真源地图）"
            onClick={() => openModal({ kind: 'outline' })}
          >
            大纲编辑
          </button>
          {activeMap && (
            <button
              className="mini"
              title="在 DB真源 与 磁盘真源 之间切换（覆盖操作，需二次确认）"
              onClick={() => confirmSwitchMapMode(activeMap)}
            >
              {activeMap.mode === 'fs' ? '切换为 DB真源' : '切换为磁盘真源'}
            </button>
          )}
          <button className="mini" onClick={() => zoom(1.2)}>
            放大
          </button>
          <button className="mini" onClick={() => zoom(0.83)}>
            缩小
          </button>
          <button
            className="mini"
            onClick={() => {
              if (!useAppStore.getState().selectedId) useAppStore.setState({ selectedId: 'ROOT' });
              openSide();
            }}
          >
            节点文档
          </button>
          <button
            className="mini"
            title="查看当前工程的 Git 状态、分支与变更"
            onClick={() => {
              if (!activeMap) {
                navigate('/git');
                return;
              }
              const target = `/git?mapId=${encodeURIComponent(activeMap.id)}`;
              if (activeMap.mode === 'fs') {
                navigate(target);
                return;
              }
              // Git 管理只能针对磁盘目录：DB 真源先提示并支持一键切换
              Modal.confirm({
                title: 'Git 管理需要切换到磁盘真源',
                content: `「${activeMap.title}」当前是 DB 真源，Git 管理只能作用于磁盘目录。点击「一键切换」会把数据库结构写入磁盘目录并切换为磁盘真源。`,
                okText: '一键切换',
                cancelText: '取消',
                onOk: async () => {
                  try {
                    await useAppStore.getState().switchToFs(activeMap.id);
                    message.success('已切换为磁盘真源');
                    navigate(target);
                  } catch (e) {
                    message.error(errorMessage(e, '切换为磁盘真源失败'));
                    throw e;
                  }
                },
              });
            }}
          >
            Git 管理
          </button>
        </div>
      )}

      {location.pathname === '/git' && (
        <div id="homeTools">
          {gitMapId && (
            <button
              className="mini"
              onClick={() => navigate(`/map/${encodeURIComponent(gitMapId)}`)}
            >
              ← 返回脑图
            </button>
          )}
          <button className="mini" onClick={() => navigate('/')}>
            返回首页
          </button>
        </div>
      )}

      {location.pathname === '/git/repos' && (
        <div id="homeTools">
          <a
            href="#/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            style={{ fontSize: 12.5, color: '#1d4ed8', textDecoration: 'none', border: '1px solid #d7dee8', borderRadius: 6, padding: '5px 10px' }}
          >
            ← 返回首页
          </a>
          <button className="mini" onClick={() => void (window as unknown as { __lmGitAdd?: () => void }).__lmGitAdd?.()}>
            添加仓库
          </button>
          <button
            className="mini danger"
            onClick={() => void (window as unknown as { __lmGitRemove?: () => void }).__lmGitRemove?.()}
          >
            移除仓库
          </button>
        </div>
      )}
    </div>
  );
}

function RouterView(): JSX.Element {
  const location = useLocation();
  const loadMaps = useAppStore((s) => s.loadMaps);

  // 应用启动时从后端加载地图列表（所有数据以数据库为准）
  useEffect(() => {
    void loadMaps();
  }, [loadMaps]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <TopBar />
      <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        <Routes location={location} key={location.pathname}>
          <Route path="/" element={<HomePage />} />
          <Route path="/map/:mapId" element={<MindMapPage />} />
          <Route path="/git" element={<GitProjectPage />} />
          <Route path="/git/repos" element={<GitPage />} />
          <Route path="/note" element={<NotePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        {/* 全局 Modal 容器：所有路由共享 Map/Node/Prop/Picker/Repo 弹窗 */}
        <Modals />
      </div>
    </div>
  );
}

export default function App(): JSX.Element {
  return (
    <ConfigProvider>
      <HashRouter>
        <RouterView />
      </HashRouter>
    </ConfigProvider>
  );
}
