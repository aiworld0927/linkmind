import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal, message } from 'antd';
import { useAppStore, useActiveMap, ModalState, selectInfo } from '@/store';
import type { FsDirListing } from '@/features/git/types';
import type { TreeMap, TreeNode } from '@/types';
import { gitApi } from '@/features/git/api';
import { mindmapApi } from '@/features/mindmap/api';
import type { TrashMapSummary } from '@/features/mindmap/api';
import { errorMessage } from '@/utils/http';

/**
 * 数据源模式切换（顶栏与「编辑知识地图」弹窗共用）。
 * - DB真源 → 磁盘真源：把数据库树写回磁盘（未绑定目录的地图在 KNOWLEDGE_ROOT /
 *   宿主 KNOWLEDGE_HOST_PATH 下按地图名新建目录与 md 文档）；
 * - 磁盘真源 → DB真源：扫描绑定目录，用磁盘结构与文档覆盖数据库。
 * 两侧均为覆盖操作，必须先经确认弹窗。
 */
export function confirmSwitchMapMode(map: TreeMap, onDone?: () => void): void {
  const toFs = map.mode !== 'fs';
  Modal.confirm({
    title: toFs ? '切换为磁盘真源' : '切换为 DB真源',
    content: toFs
      ? `将把「${map.title}」的数据库结构导出为磁盘目录与 md 文档，写入 KNOWLEDGE_HOST_PATH 对应目录；之后以磁盘为唯一事实来源。`
      : `将扫描「${map.title}」绑定的磁盘目录，用磁盘上的目录结构和文档覆盖数据库中的数据；之后以数据库为唯一事实来源。`,
    okText: toFs ? '切换为磁盘真源' : '切换为 DB真源',
    cancelText: '取消',
    onOk: async () => {
      try {
        const state = useAppStore.getState();
        if (toFs) await state.switchToFs(map.id);
        else await state.switchToDb(map.id);
        message.success(toFs ? '已切换为磁盘真源' : '已切换为 DB真源');
        onDone?.();
      } catch (e) {
        message.error(errorMessage(e, '模式切换失败'));
        throw e;
      }
    },
  });
}

/**
 * Tab 键在 textarea 内插入两个空格（而不是跳出输入框），
 * 便于用缩进书写/对齐大纲；与辅助线（每 2 字符一条）保持一致。
 */
function handleIndentTab(
  e: React.KeyboardEvent<HTMLTextAreaElement>,
  value: string,
  setValue: (next: string) => void,
): void {
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const el = e.currentTarget;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  setValue(`${value.slice(0, start)}  ${value.slice(end)}`);
  requestAnimationFrame(() => {
    el.selectionStart = el.selectionEnd = start + 2;
  });
}

/** Modal 统一容器；open 时自动聚焦内部第一个 input/textarea 并全选内容 */function ModalWrap({
  open,
  title,
  onClose,
  children,
  okText = '保存',
  onOk,
  okClass = 'mini primary',
  err,
  bodyMaxWidth,
  autoFocus = true,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  okText?: string;
  onOk?: () => string | null | undefined | void | Promise<string | null | undefined | void>;
  okClass?: string;
  err?: string;
  bodyMaxWidth?: number;
  /** 打开时是否自动聚焦首个可编辑元素；默认 true */
  autoFocus?: boolean;
}): JSX.Element {
  const [errMsg, setErrMsg] = useState<string>(err ?? '');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const prevOpenRef = useRef(false);
  useEffect(() => setErrMsg(err ?? ''), [err]);

  // open 从 false → true 时，聚焦 body 里的第一个 input/textarea 并全选已有内容
  useLayoutEffect(() => {
    if (!open) {
      prevOpenRef.current = false;
      return;
    }
    if (!autoFocus) {
      prevOpenRef.current = true;
      return;
    }
    if (prevOpenRef.current) return;
    prevOpenRef.current = true;
    // 等到下一个 tick，确保 DOM 已挂载
    const t = requestAnimationFrame(() => {
      const el = bodyRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        'input:not([disabled]), textarea:not([disabled])',
      );
      if (!el) return;
      el.focus();
      // input 全选（方便直接覆盖），textarea 仅聚焦
      if (el.tagName === 'INPUT') el.select();
    });
    return () => cancelAnimationFrame(t);
  }, [open, autoFocus]);

  const handleOk = async (): Promise<void> => {
    if (!onOk) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      const r = await onOk();
      if (typeof r === 'string' && r) {
        setErrMsg(r);
        return;
      }
      setErrMsg('');
      onClose();
    } catch (e) {
      // 后端 400/404/422 等统一在弹窗内展示
      setErrMsg(errorMessage(e, '操作失败'));
    } finally {
      setBusy(false);
    }
  };

  if (!open) return <div id="modal" />;

  // 弹窗内按回车 = 点击右下角主按钮（创建/保存等）
  // 排除：多行输入框（需换行）、按钮（自身已响应回车）、输入法组合态、处理中状态
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    if (target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return;
    if (busy || !onOk) return;
    event.preventDefault();
    void handleOk();
  };

  return (
    // 遮罩空白点击不关闭，避免误触丢失未保存内容；仅关闭/取消按钮退出
    <div id="modal" className="on">
      <div
        className="modal"
        style={bodyMaxWidth ? { width: bodyMaxWidth } : undefined}
        onKeyDown={handleKeyDown}
      >
        <div className="modal-hd">
          <b>{title}</b>
          <button className="mini" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="modal-bd" ref={bodyRef}>{children}</div>
        <div className="modal-err">{errMsg}</div>
        <div className="modal-ft">
          <button className="mini" onClick={onClose} disabled={busy}>
            取消
          </button>
          {onOk && (
            <button className={okClass} onClick={() => void handleOk()} disabled={busy}>
              {busy ? '处理中…' : okText}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- MapModal ----------
function MapModal(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  const maps = useAppStore((s) => s.maps);
  const closeModal = useAppStore((s) => s.closeModal);
  const createMap = useAppStore((s) => s.createMap);
  const updateMap = useAppStore((s) => s.updateMap);
  const deleteMap = useAppStore((s) => s.deleteMap);

  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');

  const isOpen = modal?.kind === 'map';
  useEffect(() => {
    if (!isOpen) return;
    if (modal.mode === 'edit' && modal.index >= 0) {
      const m = maps[modal.index];
      setTitle(m?.title ?? '');
      setDesc(m?.desc ?? '');
    } else {
      setTitle('');
      setDesc('');
    }
  }, [isOpen, modal, maps]);

  if (!isOpen) return <div id="modal" />;

  if (modal.mode === 'delete') {
    const target = maps[modal.index];
    const onOk = async (): Promise<void> => {
      if (target) await deleteMap(target.id);
    };
    return (
      <ModalWrap
        open
        title="删除知识地图"
        onClose={closeModal}
        okText="确认删除"
        onOk={onOk}
        okClass="mini danger"
      >
        <div style={{ fontSize: 13, lineHeight: 1.8, color: '#4a5568' }}>
          确定删除「<b>{target?.title ?? ''}</b>」吗？
          <br />
          {target?.mode === 'fs'
            ? `将先把磁盘数据同步到数据库并标记为无效，再删除磁盘目录与文件（${target?.fs_path || '未绑定目录'}）。`
            : target?.fs_path
              ? `将先删除绑定的磁盘目录与文件（${target.fs_path}），再把数据库中的关联数据标记为无效。`
              : '将把数据库中的关联数据标记为无效。'}
          <br />
          删除后地图会移入「回收站」，可在回收站中永久删除。
          <br />
          <span style={{ color: '#b45309' }}>
            注意：磁盘文件会在删除时一并移除，请确认目录内容已备份。
          </span>
        </div>
      </ModalWrap>
    );
  }

  const editing = modal.mode === 'edit' && modal.index >= 0;
  const targetMap = editing ? maps[modal.index] : null;

  const onOk = async (): Promise<string | null> => {
    const t = title.trim();
    if (!t) return '请填写地图名称';
    if (t.length > 30) return '地图名称不能超过 30 个字';
    if (maps.some((m, i) => m.title === t && i !== modal.index)) return '已存在同名知识地图';
    if (editing && targetMap) {
      await updateMap(targetMap.id, { title: t, desc: desc.trim() });
    } else {
      await createMap(t, desc.trim());
    }
    return null;
  };

  return (
    <ModalWrap
      open={isOpen}
      title={editing ? '编辑知识地图' : '新建知识地图'}
      onClose={closeModal}
      okText="保存"
      onOk={onOk}
    >
      <label>地图名称</label>
      <input
        maxLength={30}
        value={title}
        placeholder="例如：机器学习基础"
        onChange={(e) => setTitle(e.target.value)}
      />
      <label>地图描述</label>
      <textarea
        maxLength={80}
        placeholder="一句话说明这张脑图"
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
      />
      {editing && targetMap && (
        <div className="lm-mode-row">
          <span>数据源：{targetMap.mode === 'fs' ? '磁盘真源' : 'DB真源'}</span>
          <button
            type="button"
            className="mini"
            onClick={() => confirmSwitchMapMode(targetMap, closeModal)}
          >
            {targetMap.mode === 'fs' ? '切换为 DB真源' : '切换为磁盘真源'}
          </button>
        </div>
      )}
    </ModalWrap>
  );
}

// ---------- NodeModal ----------
function NodeModal(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  const map = useActiveMap();
  const closeModal = useAppStore((s) => s.closeModal);
  const addNode = useAppStore((s) => s.addNode);
  const renameNode = useAppStore((s) => s.renameNode);
  const deleteNode = useAppStore((s) => s.deleteNode);

  const [name, setName] = useState('');

  const isOpen = modal?.kind === 'node';
  useEffect(() => {
    if (!isOpen || !map) return;
    if (modal.mode === 'rename') {
      const info = selectInfo(map, modal.nodeId);
      setName(info ? info.name : '');
    } else {
      setName('');
    }
  }, [isOpen, modal, map]);

  if (!isOpen || !map) return <div id="modal" />;

  if (modal.mode === 'add-child') {
    const info = selectInfo(map, modal.nodeId);
    const parentName = info ? info.name : map.title;
    const onOk = async (): Promise<string | null> => {
      const n = name.trim();
      if (!n) return '请填写节点名称';
      if (n.length > 30) return '节点名称不能超过 30 个字';
      // 同级重名检查
      const list = info?.isRoot ? map.nodes : info?.node?.children ?? [];
      if (list.some((x) => x.name === n)) return '同级已存在同名节点';
      await addNode(modal.nodeId, n);
      return null;
    };
    return (
      <ModalWrap open title="新增子节点" onClose={closeModal} okText="创建" onOk={onOk}>
        <label>父节点</label>
        <div style={{ fontSize: 13, color: '#4a5568', marginBottom: 4 }}>{parentName}</div>
        <label>节点名称</label>
        <input
          maxLength={30}
          placeholder="例如：需求洞察"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </ModalWrap>
    );
  }

  if (modal.mode === 'rename') {
    const info = selectInfo(map, modal.nodeId);
    const isRoot = info?.isRoot ?? modal.nodeId === 'ROOT';
    const onOk = async (): Promise<string | null> => {
      const n = name.trim();
      if (!n) return '节点名称不能为空';
      if (n.length > 30) return '节点名称不能超过 30 个字';
      if (!isRoot && info?.siblings.some((x) => x.name === n)) return '同级已存在同名节点';
      if (isRoot) {
        // ROOT 即地图 title
        const updateMap = useAppStore.getState().updateMap;
        await updateMap(map.id, { title: n });
      } else {
        await renameNode(modal.nodeId, n);
      }
      return null;
    };
    return (
      <ModalWrap open title="修改节点" onClose={closeModal} okText="保存" onOk={onOk}>
        <label>节点名称</label>
        <input
          maxLength={30}
          value={name}
          placeholder="节点名称"
          onChange={(e) => setName(e.target.value)}
        />
      </ModalWrap>
    );
  }

  if (modal.mode === 'delete') {
    const info = selectInfo(map, modal.nodeId);
    const onOk = async (): Promise<void> => {
      await deleteNode(modal.nodeId);
    };
    return (
      <ModalWrap
        open
        title="删除节点"
        onClose={closeModal}
        okText="确认删除"
        onOk={onOk}
        okClass="mini danger"
      >
        <div style={{ fontSize: 13, lineHeight: 1.8, color: '#4a5568' }}>
          确定删除「<b>{info?.name ?? modal.nodeId}</b>」吗？
          <br />
          该节点的所有子节点和文档都会被一起删除。
        </div>
      </ModalWrap>
    );
  }

  return <div id="modal" />;
}

// ---------- PropModal（文档：新建 / 重命名 / 删除）----------
/**
 * fs 与 db 模式统一按「文档」处理：
 *  - 新建时只填文档名称，正文不在弹窗里填写；创建成功后直接跳转到笔记页的编辑模式；
 *  - 编辑时仅重命名文档（正文在笔记页维护）；
 *  - 删除时同时删除文档正文。
 */
function PropModal(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  const map = useActiveMap();
  const closeModal = useAppStore((s) => s.closeModal);
  const addProp = useAppStore((s) => s.addProp);
  const updateProp = useAppStore((s) => s.updateProp);
  const deleteProp = useAppStore((s) => s.deleteProp);
  const navigate = useNavigate();

  const [label, setLabel] = useState('');

  const isOpen = modal?.kind === 'prop';
  useEffect(() => {
    if (!isOpen || !map) return;
    const info = selectInfo(map, modal.nodeId);
    const props = info?.props ?? [];
    const p = props[modal.propIndex];
    setLabel(modal.mode === 'edit' && p ? p.label || '' : '');
  }, [isOpen, modal, map]);

  if (!isOpen || !map) return <div id="modal" />;

  if (modal.mode === 'delete') {
    const info = selectInfo(map, modal.nodeId);
    const p = info?.props[modal.propIndex];
    const onOk = async (): Promise<void> => deleteProp(modal.nodeId, modal.propIndex);
    return (
      <ModalWrap
        open
        title="删除文档"
        onClose={closeModal}
        okText="确认删除"
        onOk={onOk}
        okClass="mini danger"
      >
        <div style={{ fontSize: 13, lineHeight: 1.8, color: '#4a5568' }}>
          确定删除文档「<b>{p?.label || '文档'}</b>」及其正文内容吗？
          {map.mode === 'fs' && (
            <>
              <br />
              磁盘上的 md 文件会同步删除，无法恢复。
            </>
          )}
        </div>
      </ModalWrap>
    );
  }

  const editing = modal.mode === 'edit';
  const onOk = async (): Promise<string | null> => {
    const l = label.trim();
    if (!l) return '请填写文档名称';
    if (l.length > 30) return '文档名称不能超过 30 个字';

    // 正文统一在笔记页维护，这里始终提交空 note（仅用于兼容接口签名）
    const emptyNote = { c: '', t: [], r: '' };
    if (editing) {
      await updateProp(modal.nodeId, modal.propIndex, { label: l, note: emptyNote });
      return null;
    }

    const created = await addProp(modal.nodeId, { label: l, note: emptyNote });

    // 创建成功 → 关闭弹窗，并直接进入新文档的编辑模式
    closeModal();
    const state = useAppStore.getState();
    const mapId = state.activeMapId;
    if (mapId && created.prop_id) {
      const active = state.maps.find((m) => m.id === mapId);
      const props = active ? selectInfo(active, modal.nodeId)?.props ?? [] : [];
      const idx = props.findIndex((p) => p.prop_id === created.prop_id);
      const search = new URLSearchParams({
        title: created.label || l,
        mapId,
        nodeId: modal.nodeId,
        propId: created.prop_id,
        propIndex: String(idx >= 0 ? idx : 0),
        mode: 'edit',
      });
      navigate(`/note?${search.toString()}`);
    }
    return null;
  };

  return (
    <ModalWrap
      open
      title={editing ? '重命名文档' : '新建文档'}
      onClose={closeModal}
      okText={editing ? '保存' : '创建并编辑'}
      onOk={onOk}
    >
      <label>文档名称</label>
      <input
        maxLength={30}
        value={label}
        placeholder="例如：核心概念"
        onChange={(e) => setLabel(e.target.value)}
      />
      <div style={{ paddingTop: 8, fontSize: 12, color: '#8a94a6', lineHeight: 1.6 }}>
        {editing
          ? '文档正文请点击「打开文档」在笔记编辑页修改。'
          : map.mode === 'fs'
            ? `将创建 md 文件「${label.trim() || '未命名'}.md」，创建后自动进入编辑模式。`
            : '创建后自动进入编辑模式填写正文。'}
      </div>
    </ModalWrap>
  );
}

// ---------- PickerModal ----------
// 交互（docs/15 §C-7）：
//  打开即展示 KNOWLEDGE_ROOT 顶层目录（无需先登记 Git 仓库）
//  支持逐级下钻 / 上一级 / 面包屑回跳
//  fs 模式 title 强制 = 目录名，因此根目录（path=''）禁止导入
//  >500 个 md 时后端返回 400，前端二次确认后带 force=1 重试
interface PickerState {
  listing: FsDirListing | null;
  loading: boolean;
  err: string;
  importing: boolean;
  /** 待强确认的导入（>500 md 警告） */
  confirmForce: { path: string; name: string } | null;
  /** 当前浏览根目录的服务器绝对路径（默认 KNOWLEDGE_ROOT） */
  root: string;
  /** 是否使用了非默认根目录（影响导入参数：需拼成绝对路径） */
  rootCustom: boolean;
  /** 本次弹窗内已进入过的子目录（相对当前根），用于文件夹打开/关闭图标 */
  opened: string[];
}

/** 文件夹图标：open=true 打开态（内含纸张），false 关闭态 */
function FolderIcon({ open }: { open: boolean }): JSX.Element {
  return (
    <svg className="pk-dir-ic" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      {open ? (
        <>
          <path
            d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5V10H5.6a2 2 0 0 0-1.9 1.4L3 13V6.5z"
            fill="#fbbf24"
            stroke="#e79a12"
            strokeWidth="1"
          />
          <path
            d="M5.6 10H21l-2.5 7.6a1.5 1.5 0 0 1-1.4 1H4.4a1.5 1.5 0 0 1-1.4-2L5.6 10z"
            fill="#fcd34d"
            stroke="#e79a12"
            strokeWidth="1"
          />
        </>
      ) : (
        <path
          d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-11z"
          fill="#fbbf24"
          stroke="#e79a12"
          strokeWidth="1"
        />
      )}
    </svg>
  );
}

function PickerModal(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const importMap = useAppStore((s) => s.importMap);
  const importGit = useAppStore((s) => s.importGit);
  const importText = useAppStore((s) => s.importText);

  const isOpen = modal?.kind === 'picker';

  /** 导入通道：磁盘真源（扫描服务器目录）/ Git 仓库克隆 / DB真源模式（TXT 大纲落库） */
  const [tab, setTab] = useState<'dir' | 'txt' | 'git'>('dir');

  const [state, setState] = useState<PickerState>({
    listing: null,
    loading: false,
    err: '',
    importing: false,
    confirmForce: null,
    root: '',
    rootCustom: false,
    opened: [],
  });

  /** 根目录切换输入态 */
  const [rootEditing, setRootEditing] = useState(false);
  const [rootInput, setRootInput] = useState('');

  /** TXT 页签状态（地图名称取大纲第一行，不再单独维护） */
  const [txt, setTxt] = useState<{ content: string; fileName: string }>({
    content: '',
    fileName: '',
  });

  /** Git 地址导入页签状态 */
  const [git, setGit] = useState({ url: '', branch: '', name: '' });

  /** 读取指定目录（path 相对 root；root 为空 = KNOWLEDGE_ROOT，custom 标记是否自定义根） */
  const loadDir = async (
    path: string,
    rootPath?: string,
    custom?: boolean,
    resetOpened = false,
  ): Promise<boolean> => {
    setState((s) => ({ ...s, loading: true, err: '' }));
    try {
      const r = await gitApi.listDirs(path, rootPath);
      setState((s) => {
        // 只有「切换根目录」才重置打开态；普通导航保留已进入过的目录（用于打开态图标）
        const nextOpened = resetOpened
          ? []
          : path
            ? Array.from(new Set([...s.opened, path]))
            : s.opened;
        return {
          ...s,
          listing: r.data,
          loading: false,
          root: r.data.root ?? '',
          rootCustom: custom === undefined ? s.rootCustom : custom,
          opened: nextOpened,
        };
      });
      return true;
    } catch (e) {
      setState((s) => ({
        ...s,
        loading: false,
        err: e instanceof Error ? e.message : '读取目录失败',
      }));
      return false;
    }
  };

  /** 在当前根目录内导航（保持自定义根） */
  const nav = (path: string): Promise<boolean> =>
    loadDir(path, state.rootCustom ? state.root || undefined : undefined, state.rootCustom);

  /** 应用「切换根目录」输入：必须是服务器绝对路径 */
  const applyRoot = async (): Promise<void> => {
    const v = rootInput.trim();
    if (!v) {
      setState((s) => ({ ...s, err: '请输入根目录绝对路径' }));
      return;
    }
    if (!v.startsWith('/')) {
      setState((s) => ({ ...s, err: '根目录必须是服务器绝对路径（以 / 开头）' }));
      return;
    }
    if (await loadDir('', v, true, true)) setRootEditing(false);
  };

  // 打开时默认加载 KNOWLEDGE_ROOT
  useEffect(() => {
    if (!isOpen) return;
    setTab('dir');
    setRootEditing(false);
    setRootInput('');
    setState({
      listing: null,
      loading: true,
      err: '',
      importing: false,
      confirmForce: null,
      root: '',
      rootCustom: false,
      opened: [],
    });
    setTxt({ content: '', fileName: '' });
    setGit({ url: '', branch: '', name: '' });
    void loadDir('');
  }, [isOpen]);

  /** 选择 txt/md 文件后读入文本（地图名取大纲第一行，无需单独填写） */
  const onPickFile = (file: File | undefined): void => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setTxt({ content: String(reader.result ?? ''), fileName: file.name });
    };
    reader.readAsText(file, 'utf-8');
  };

  /** TXT 大纲导入（第一行即地图名称） */
  const doImportText = async (): Promise<void> => {
    if (!txt.content.trim()) {
      setState((s) => ({ ...s, err: '请先选择或粘贴大纲文本' }));
      return;
    }
    setState((s) => ({ ...s, importing: true, err: '', confirmForce: null }));
    try {
      await importText({ content: txt.content });
      closeModal();
    } catch (e) {
      setState((s) => ({ ...s, importing: false, err: errorMessage(e, '导入失败') }));
    }
  };

  /** Git 仓库导入：后端 clone --depth 1 到 KNOWLEDGE_ROOT 并注册为磁盘真源地图 */
  const doImportGit = async (): Promise<void> => {
    const url = git.url.trim();
    if (!url) {
      setState((s) => ({ ...s, err: '请填写 Git 仓库地址' }));
      return;
    }
    setState((s) => ({ ...s, importing: true, err: '', confirmForce: null }));
    try {
      await importGit({
        url,
        branch: git.branch.trim() || null,
        name: git.name.trim() || null,
      });
      closeModal();
    } catch (e) {
      setState((s) => ({ ...s, importing: false, err: errorMessage(e, '导入失败') }));
    }
  };

  const doImport = async (path: string, force = false): Promise<void> => {
    setState((s) => ({ ...s, importing: true, err: '', confirmForce: null }));
    try {
      await importMap({ path, mode: 'fs', force });
      closeModal();
    } catch (e) {
      const msg = errorMessage(e, '导入失败');
      // 目录 md 过多 → 提示用户二次确认后强制导入
      if (!force && msg.includes('force=1')) {
        const name = path.split('/').pop() ?? path;
        setState((s) => ({ ...s, importing: false, confirmForce: { path, name } }));
        return;
      }
      setState((s) => ({ ...s, importing: false, err: msg }));
    }
  };

  if (!isOpen) return <div id="picker" />;

  const { listing, loading, err, importing, confirmForce } = state;
  const atRoot = !listing || listing.path === '';
  /** 默认根目录（KNOWLEDGE_ROOT）本身不可导入；自定义根目录允许直接导入 */
  const canImportHere = !!listing && !(atRoot && !state.rootCustom);
  // 面包屑：根目录名 / 各级子目录
  const crumbs = listing && listing.path ? listing.path.split('/') : [];

  /** 把相对当前根目录的路径转成导入参数：默认根用相对路径，自定义根用绝对路径 */
  const importPath = (rel: string): string => {
    if (!state.rootCustom) return rel;
    const root = (state.root || '').replace(/\/+$/, '');
    return rel ? `${root}/${rel}` : root;
  };

  return (
    <div id="picker" className="on">
      <div className="pk">
        <div className="pk-hd">
          <b>导入知识地图</b>
          <button className="mini" onClick={closeModal}>
            关闭
          </button>
        </div>

        <div className="pk-tabs">
          <button
            className={`mini ${tab === 'dir' ? 'primary' : ''}`}
            onClick={() => setTab('dir')}
            disabled={importing}
          >
            磁盘真源
          </button>
          <button
            className={`mini ${tab === 'txt' ? 'primary' : ''}`}
            onClick={() => setTab('txt')}
            disabled={importing}
          >
            DB真源模式
          </button>
          <button
            className={`mini ${tab === 'git' ? 'primary' : ''}`}
            onClick={() => setTab('git')}
            disabled={importing}
          >
            Git 仓库
          </button>
        </div>

        {tab === 'dir' ? (
          <>
            {/* 根目录：默认 KNOWLEDGE_ROOT，可切换为其他服务器绝对路径 */}
            <div className="pk-rootbar">
              <span className="pk-root-label">
                <FolderIcon open />
                根目录
              </span>
              {rootEditing ? (
                <>
                  <input
                    className="pk-root-input"
                    value={rootInput}
                    placeholder="/data/knowledge（服务器绝对路径）"
                    onChange={(e) => setRootInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void applyRoot();
                      if (e.key === 'Escape') setRootEditing(false);
                    }}
                    autoFocus
                  />
                  <button className="mini primary" onClick={() => void applyRoot()} disabled={loading}>
                    确定
                  </button>
                  <button className="mini" onClick={() => setRootEditing(false)}>
                    取消
                  </button>
                </>
              ) : (
                <>
                  <code className="pk-root-path" title={listing?.root || 'KNOWLEDGE_ROOT'}>
                    {listing?.root || 'KNOWLEDGE_ROOT'}
                  </code>
                  <button
                    className="mini"
                    onClick={() => {
                      setRootInput(listing?.root || '');
                      setRootEditing(true);
                    }}
                    disabled={loading}
                  >
                    切换根目录
                  </button>
                  {state.rootCustom && (
                    <button
                      className="mini"
                      onClick={() => {
                        setRootEditing(false);
                        setRootInput('');
                        void loadDir('', undefined, false, true);
                      }}
                      disabled={loading}
                    >
                      默认根目录
                    </button>
                  )}
                </>
              )}
            </div>
            {!rootEditing && (
              <div className="pk-hint">
                默认浏览 KNOWLEDGE_ROOT；也可点击「切换根目录」填写其他服务器绝对路径（容器内需已挂载该目录）。
              </div>
            )}

            <div className="pk-path">
              <span>
                <a
                  onClick={() => void loadDir('', state.rootCustom ? state.root : undefined, state.rootCustom)}
                  title={state.rootCustom ? '回到所选根目录' : '回到知识库根目录（KNOWLEDGE_ROOT）'}
                >
                  {(listing?.rootName ?? '知识库') + '/'}
                </a>
                {crumbs.map((seg, i) => {
                  const sub = crumbs.slice(0, i + 1).join('/');
                  const last = i === crumbs.length - 1;
                  return (
                    <span key={sub}>
                      {last ? (
                        <span className="cur">{seg}</span>
                      ) : (
                        <a onClick={() => void nav(sub)}>{seg}</a>
                      )}
                      {!last && <span> / </span>}
                    </span>
                  );
                })}
              </span>
            </div>

            <div className="pk-list">
              {loading && <div className="pk-empty">加载中…</div>}
              {!loading && listing && (
                <>
                  {listing.dirs.length === 0 ? (
                    <div className="pk-empty">
                      {atRoot
                        ? state.rootCustom
                          ? '该根目录没有子目录，可直接导入此目录'
                          : '知识库根目录下没有子目录，请先将知识目录放入 KNOWLEDGE_ROOT，或切换根目录'
                        : '当前目录没有子目录，可直接导入此目录'}
                    </div>
                  ) : (
                    listing.dirs.map((d) => (
                      <div className="pk-row" key={d.path} onClick={() => void nav(d.path)}>
                        <FolderIcon open={state.opened.includes(d.path)} />
                        <span className="nm">{d.name}</span>
                        <span className="meta">
                          {d.mdCount} 篇文档{d.hasChildren ? ' · 含子目录' : ''}
                        </span>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
          </>
        ) : tab === 'git' ? (
          <>
            <div className="pk-path">
              <span>支持 http(s) / ssh / git 协议；私有仓库需容器内已配置对应凭据</span>
            </div>
            <div className="pk-list pk-txt">
              <div className="pk-field">
                <label>
                  仓库地址
                  <em>例如 https://github.com/team/linkmind.git</em>
                </label>
                <input
                  className="pk-input"
                  value={git.url}
                  placeholder="https://github.com/team/linkmind.git"
                  onChange={(e) => setGit((s) => ({ ...s, url: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void doImportGit();
                  }}
                  spellCheck={false}
                />
              </div>
              <div className="pk-field">
                <label>
                  分支
                  <em>留空 = 仓库默认分支</em>
                </label>
                <input
                  className="pk-input"
                  value={git.branch}
                  placeholder="main"
                  onChange={(e) => setGit((s) => ({ ...s, branch: e.target.value }))}
                  spellCheck={false}
                />
              </div>
              <div className="pk-field">
                <label>
                  目录名
                  <em>留空 = 取仓库名，最长 30 字符</em>
                </label>
                <input
                  className="pk-input"
                  value={git.name}
                  placeholder="导入后的目录名"
                  maxLength={30}
                  onChange={(e) => setGit((s) => ({ ...s, name: e.target.value }))}
                  spellCheck={false}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="pk-path">
              <span>
                第一行 = 知识地图名称；缩进（2 空格）表示下一级；也支持 Markdown 列表 / 标题
              </span>
            </div>
            <div className="pk-list pk-txt">
              <label
                className={`pk-drop ${txt.fileName ? 'has' : ''}`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  onPickFile(e.dataTransfer.files?.[0]);
                }}
              >
                <input
                  type="file"
                  accept=".txt,.md,.markdown,text/plain,text/markdown"
                  onChange={(e) => onPickFile(e.target.files?.[0])}
                  hidden
                />
                <span className="pk-drop-ic">⇪</span>
                <span className="pk-drop-main">
                  {txt.fileName || '点击选择文件，或拖拽到这里'}
                </span>
                <span className="pk-drop-sub">
                  {txt.fileName
                    ? '已读取内容，可在下方继续编辑'
                    : '支持 .txt / .md，也可以直接在下方粘贴大纲'}
                </span>
              </label>

              <div className="pk-field">
                <label>
                  大纲内容
                  <em>第一行就是地图名称，无需另填；缩进两空格一级，竖向辅助线每 2 字符一条</em>
                </label>
                <textarea
                  className="pk-text"
                  placeholder={'架构师\n  架构指标\n    SLA服务等级协议\n      可用性\n      准确性'}
                  value={txt.content}
                  onChange={(e) => setTxt((s) => ({ ...s, content: e.target.value }))}
                  rows={10}
                  spellCheck={false}
                  onKeyDown={(e) =>
                    handleIndentTab(e, txt.content, (next) =>
                      setTxt((s) => ({ ...s, content: next })),
                    )
                  }
                />
              </div>
            </div>
          </>
        )}

        <div className="pk-ft">
          <span className={`pk-tip ${err || confirmForce ? 'err' : ''}`}>
            {tab === 'git'
              ? err ||
                (git.url.trim()
                  ? '将执行 git clone --depth 1 到 KNOWLEDGE_ROOT，并注册为磁盘真源地图'
                  : '填写 Git 仓库地址后克隆导入')
              : tab === 'txt'
              ? err ||
                (txt.content.trim()
                  ? `共 ${txt.content.split('\n').filter((l) => l.trim()).length} 行文本，节点数由缩进层级决定`
                  : '选择 .txt/.md 文件，或直接粘贴大纲文本')
              : confirmForce
                ? `「${confirmForce.name}」文档较多，导入可能耗时较长，确定继续吗？`
                : err
                  ? err
                  : !listing
                    ? ''
                    : atRoot
                      ? state.rootCustom
                        ? `当前根目录「${listing.name}」含 ${listing.mdCount} 篇文档，可直接导入，或下钻选择子目录`
                        : `共 ${listing.dirs.length} 个目录，请下钻选择要导入的目录（根目录不可直接导入）`
                      : `将把「${listing.name}」作为知识地图，含 ${listing.mdCount} 篇文档`}
          </span>
          <span style={{ flex: 1 }} />
          {tab === 'git' ? (
            <>
              <button className="mini" onClick={closeModal} disabled={importing}>
                取消
              </button>
              <button
                className="mini primary"
                onClick={() => void doImportGit()}
                disabled={importing || !git.url.trim()}
              >
                {importing ? '克隆中…' : '克隆并导入'}
              </button>
            </>
          ) : tab === 'txt' ? (
            <>
              <button className="mini" onClick={closeModal} disabled={importing}>
                取消
              </button>
              <button
                className="mini primary"
                onClick={() => void doImportText()}
                disabled={importing || !txt.content.trim()}
              >
                {importing ? '导入中…' : '导入文本'}
              </button>
            </>
          ) : confirmForce ? (
            <>
              <button
                className="mini"
                onClick={() => setState((s) => ({ ...s, confirmForce: null }))}
                disabled={importing}
              >
                取消
              </button>
              <button
                className="mini primary"
                onClick={() => void doImport(confirmForce.path, true)}
                disabled={importing}
              >
                {importing ? '导入中…' : '仍然导入'}
              </button>
            </>
          ) : (
            <>
              <button
                className="mini"
                onClick={() => listing && void nav(listing.parent ?? '')}
                disabled={!listing || listing.parent === null || loading}
              >
                上一级
              </button>
              <button
                className="mini primary"
                onClick={() => listing && void doImport(importPath(listing.path))}
                disabled={!canImportHere || importing || loading}
              >
                {importing ? '导入中…' : listing ? `导入「${listing.name}」` : '导入此目录'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- RepoModal ----------
function RepoModal(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);

  const [name, setName] = useState('');
  const [fsPath, setFsPath] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const formRef = useRef<HTMLDivElement>(null);
  const isOpen = modal?.kind === 'repo';

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setFsPath('');
    setErr('');
  }, [isOpen]);

  // RepoModal 是条件渲染，挂载时自动聚焦首个 input
  useLayoutEffect(() => {
    if (!isOpen) return;
    const t = requestAnimationFrame(() => {
      const el = formRef.current?.querySelector<HTMLInputElement>(
        'input:not([disabled])',
      );
      if (el) {
        el.focus();
        el.select();
      }
    });
    return () => cancelAnimationFrame(t);
  }, [isOpen]);

  const candidates = useMemo(
    () => [
      { name: '示例知识库', fsPath: '示例知识库' },
      { name: '机器学习知识库', fsPath: '示例知识库/机器学习' },
    ],
    [],
  );

  const submit = async (): Promise<void> => {
    const n = name.trim();
    const p = fsPath.trim().replace(/^\/+|\/+$/g, '');
    if (!n) {
      setErr('请填写仓库名称');
      return;
    }
    if (!p) {
      setErr('请填写起始目录');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await gitApi.createRepo({
        name: n,
        fs_path: p,
        init: true,
        remote_url: null,
      });
      closeModal();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '添加失败');
    } finally {
      setBusy(false);
    }
  };

  if (!isOpen) return <div id="repoDlg" />;

  return (
    <div id="repoDlg" className="on">
      <div className="modal" style={{ width: 520 }}>
        <div className="modal-hd">
          <b>添加知识仓库</b>
          <button className="mini" onClick={closeModal}>
            关闭
          </button>
        </div>
        <div className="modal-bd" ref={formRef}>
          <label>仓库名称</label>
          <input
            maxLength={30}
            placeholder="例如：示例知识库"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <label>起始目录（相对知识库根目录，可留空）</label>
          <input
            placeholder="示例知识库"
            value={fsPath}
            onChange={(e) => setFsPath(e.target.value)}
          />
          <div style={{ marginTop: 10 }}>
            <div className="mini-empty" style={{ marginBottom: 6 }}>
              候选仓库（点击填入）
            </div>
            {candidates.map((c, i) => (
              <div
                className="cand"
                key={i}
                onClick={() => {
                  setName(c.name);
                  setFsPath(c.fsPath);
                }}
              >
                <b>{c.name}</b>
                <span>{c.fsPath}</span>
              </div>
            ))}
          </div>
          <div className="pTip">
            知识仓库是独立 git 仓库，与产品工程仓库无关。登记时会在后端真实创建。
          </div>
        </div>
        <div className="modal-err">{err}</div>
        <div className="modal-ft">
          <button className="mini" onClick={closeModal} disabled={busy}>
            取消
          </button>
          <button className="mini primary" onClick={submit} disabled={busy}>
            {busy ? '添加中…' : '添加'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- OutlineModal ----------
/** 把当前脑图序列化成 TXT 大纲（第一行 = 地图名称，其后每级 2 空格缩进）。 */
function serializeOutline(map: { title: string; nodes?: TreeNode[] }): string {
  const lines: string[] = [map.title];
  const walk = (nodes: TreeNode[] | undefined, depth: number): void => {
    (nodes ?? []).forEach((n) => {
      lines.push('  '.repeat(depth) + n.name);
      walk(n.children, depth + 1);
    });
  };
  walk(map.nodes, 1);
  return lines.join('\n');
}

/**
 * 大纲编辑：以 TXT 缩进大纲方式查看并整体替换脑图结构（仅 DB 真源地图）。
 * 与「导入 TXT」使用同一套格式，便于双向复制粘贴。
 */
function OutlineModal(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const updateOutline = useAppStore((s) => s.updateOutline);
  const map = useActiveMap();
  const isOpen = modal?.kind === 'outline';

  const [text, setText] = useState('');
  const isFs = map?.mode === 'fs';

  useEffect(() => {
    if (!isOpen || !map) return;
    setText(serializeOutline(map));
    // 仅在打开瞬间初始化一次，避免编辑中被覆盖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  return (
    <ModalWrap
      open={isOpen}
      title={`大纲编辑${map ? ` · ${map.title}` : ''}`}
      onClose={closeModal}
      okText="保存大纲"
      bodyMaxWidth={760}
      autoFocus={false}
      onOk={async () => {
        if (!map) return '地图尚未加载';
        if (isFs) return '磁盘真源地图请直接在服务器上编辑目录/文件';
        if (!text.trim()) return '大纲不能为空';
        await updateOutline(map.id, { content: text });
        return undefined;
      }}
    >
      {isFs ? (
        <div className="pk-tip err">
          当前是磁盘真源地图（目录：{map?.fs_path}），结构以磁盘为准，不支持大纲改写。
          可先「同步到 DB 模式」后再编辑。
        </div>
      ) : (
        <>
          <div className="pk-field">
            <label>
              大纲
              <em>第一行是地图名称，缩进两空格表示下一级；保存会整体替换现有节点</em>
            </label>
            <textarea
              className="pk-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={14}
              spellCheck={false}
              onKeyDown={(e) => handleIndentTab(e, text, setText)}
            />
          </div>
        </>
      )}
    </ModalWrap>
  );
}

// ---------- TrashModal ----------
/**
 * 回收站：展示已软删除知识地图，支持永久删除（物理清理 DB 中的无效数据）。
 * 删除动作本身已按模式处理磁盘文件，这里不再触碰磁盘。
 */
function TrashModal(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  const closeModal = useAppStore((s) => s.closeModal);
  const refreshTree = useAppStore((s) => s.refreshTree);
  const restoreMapStore = useAppStore((s) => s.restoreMap);
  const navigate = useNavigate();
  const isOpen = modal?.kind === 'trash';

  const [items, setItems] = useState<TrashMapSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setErr('');
    try {
      const { data } = await mindmapApi.listTrash();
      setItems(data);
    } catch (e) {
      setErr(errorMessage(e, '读取回收站失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setItems([]);
    void load();
  }, [isOpen, load]);

  /** 从回收站打开脑图（只读）：先加载 allow_deleted 数据，成功后关闭回收站并跳转 */
  const openMap = async (item: TrashMapSummary): Promise<void> => {
    setBusyId(item.id);
    try {
      const preview = await refreshTree(item.id, true);
      if (!preview) {
        message.error('打开失败：无法读取该地图数据');
        return;
      }
      // 先关闭回收站弹窗，再进入脑图
      closeModal();
      navigate(`/map/${item.id}`);
    } finally {
      setBusyId('');
    }
  };

  /** 取消删除：把 deleted_at 置 NULL；fs 模式会把 DB 数据重新写回磁盘目录 */
  const restore = (item: TrashMapSummary): void => {
    Modal.confirm({
      title: '取消删除',
      content:
        item.mode === 'fs'
          ? `将把「${item.title}」从回收站恢复为磁盘真源：磁盘目录会由数据库中保存的节点与文档重新生成。`
          : `将把「${item.title}」从回收站恢复为 DB真源。`,
      okText: '取消删除',
      cancelText: '取消',
      onOk: async () => {
        setBusyId(item.id);
        try {
          await restoreMapStore(item.id);
          message.success('已取消删除');
          await load();
        } catch (e) {
          message.error(errorMessage(e, '恢复失败'));
          throw e;
        } finally {
          setBusyId('');
        }
      },
    });
  };

  const purge = (item: TrashMapSummary): void => {
    Modal.confirm({
      title: '永久删除',
      content: `将彻底删除「${item.title}」及其 ${item.node_count} 个节点、${item.prop_count} 篇文档，无法恢复。`,
      okText: '永久删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        setBusyId(item.id);
        try {
          await mindmapApi.purgeMap(item.id);
          message.success('已永久删除');
          await load();
        } catch (e) {
          message.error(errorMessage(e, '永久删除失败'));
          throw e;
        } finally {
          setBusyId('');
        }
      },
    });
  };

  return (
    <ModalWrap open={isOpen} title="回收站" onClose={closeModal} okText="" bodyMaxWidth={720}>
      {loading ? (
        <div className="pk-empty">加载中…</div>
      ) : err ? (
        <div className="pk-tip err">{err}</div>
      ) : items.length === 0 ? (
        <div className="pk-empty">回收站为空</div>
      ) : (
        <div className="trash-list">
          {items.map((item) => (
            <div className="trash-row" key={item.id}>
              <div className="trash-main">
                <b>{item.title}</b>
                <span className="trash-meta">
                  {item.mode === 'fs' ? '磁盘真源' : 'DB真源'} · {item.node_count} 个节点 ·{' '}
                  {item.prop_count} 篇文档
                  {item.deleted_at
                    ? ` · 删除于 ${new Date(item.deleted_at).toLocaleString('zh-CN', { hour12: false })}`
                    : ''}
                </span>
              </div>
              <button
                className="mini"
                disabled={busyId === item.id}
                onClick={() => void openMap(item)}
              >
                {busyId === item.id ? '…' : '打开脑图'}
              </button>
              <button
                className="mini primary"
                disabled={busyId === item.id}
                onClick={() => restore(item)}
              >
                {busyId === item.id ? '…' : '取消删除'}
              </button>
              <button
                className="mini danger"
                disabled={busyId === item.id}
                onClick={() => purge(item)}
              >
                {busyId === item.id ? '删除中…' : '永久删除'}
              </button>
            </div>
          ))}
        </div>
      )}
    </ModalWrap>
  );
}

// ---------- 统一出口 ----------
export function Modals(): JSX.Element {
  const modal = useAppStore((s) => s.modal);
  // 根据 kind 渲染对应 modal。MapNodeProp 共用 #modal；Picker 用 #picker；Repo 用 #repoDlg。
  return (
    <>
      {(modal?.kind === 'map' || modal?.kind === 'node' || modal?.kind === 'prop') && (
        <>
          {modal.kind === 'map' && <MapModal />}
          {modal.kind === 'node' && <NodeModal />}
          {modal.kind === 'prop' && <PropModal />}
        </>
      )}
      {modal?.kind === 'picker' && <PickerModal />}
      {modal?.kind === 'repo' && <RepoModal />}
      {modal?.kind === 'outline' && <OutlineModal />}
      {modal?.kind === 'trash' && <TrashModal />}
    </>
  );
}

export default Modals;

// 消除 ESLint 未使用 ModalState 警告
export type _ModalState = ModalState;
